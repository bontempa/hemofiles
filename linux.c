// Linux operations unavailable as descriptor-relative calls in Blood 0.0.25.
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/openat2.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <unistd.h>

static int path(char *out, const uint8_t *s, size_t n) {
    if (!n || n >= PATH_MAX || memchr(s, 0, n)) return -1;
    memcpy(out, s, n);
    out[n] = 0;
    return 0;
}

// Absolute or relative host paths only at startup. Below a volume never
// cross a mount boundary (including bind mounts), even during resolution.
int hf_open(int parent, const uint8_t *s, size_t n, int dir, int volume) {
    char p[PATH_MAX];
    if (path(p,s,n)) return -1;
    if (volume && (parent < 0 || (strcmp(p,"HDD-Storage") &&
            strcmp(p,"SSD-Storage") && strcmp(p,"eMMC-Storage")))) return -1;
    struct open_how how = {
        .flags = O_CLOEXEC | (dir ? O_DIRECTORY | O_RDONLY : O_PATH),
        .resolve = RESOLVE_NO_SYMLINKS | (parent < 0 ? 0 : RESOLVE_BENEATH |
                   (volume ? 0 : RESOLVE_NO_XDEV))
    };
    return syscall(SYS_openat2, parent < 0 ? AT_FDCWD : parent, p, &how, sizeof how);
}
// Cache is an explicitly provisioned private sibling, never a user path.
// Pin and lock the directory throughout the serving loop, including between
// individual kv opens. Refuse aliases of configured volume roots.
int hf_cache(int parent, int a, int b, int c, const uint8_t *dir, size_t len) {
    struct open_how how = {
        .flags = O_RDONLY|O_DIRECTORY|O_CLOEXEC,
        .resolve = RESOLVE_BENEATH|RESOLVE_NO_SYMLINKS|RESOLVE_NO_XDEV
    };
    int fd = len ? hf_open(-1,dir,len,1,0) : syscall(SYS_openat2,parent,".hemofiles-index",&how,sizeof how);
    if (fd < 0) return -1;
    struct stat st, disk;
    int volumes[] = {a,b,c};
    if (fstat(fd,&st) || st.st_uid != geteuid() || (st.st_mode & 07777) != 0700 ||
        flock(fd,LOCK_EX|LOCK_NB)) goto fail;
    for (int i=0; i<3; i++) {
        if (fstat(volumes[i],&disk) || (st.st_dev == disk.st_dev && (len || st.st_ino == disk.st_ino))) goto fail;
    }
    umask(0077);
    return fd;
fail:
    close(fd);
    return -1;
}
void hf_close(int fd) { close(fd); }

// Reopen the already pinned regular inode, not a possibly replaced path.
int hf_reader(int fd) {
    char p[64];
    struct stat st;
    if (fstat(fd,&st) || !S_ISREG(st.st_mode)) return -1;
    snprintf(p,sizeof p,"/proc/self/fd/%d",fd);
    return open(p,O_RDONLY|O_NONBLOCK|O_CLOEXEC);
}
int hf_stat(int fd, int64_t *out, size_t n) {
    struct stat st;
    if (n < 8 || fstat(fd,&st)) return -1;
    out[0] = S_ISDIR(st.st_mode) ? 2 : S_ISREG(st.st_mode) ? 1 : 0;
    if (n>=11) {
        out[8]=st.st_mtim.tv_nsec;
        out[9]=st.st_ctim.tv_sec;
        out[10]=st.st_ctim.tv_nsec;
    }
    out[1] = st.st_size;
    out[2] = st.st_mtime;
    out[3] = st.st_nlink;
    out[4] = st.st_mode & 0777;
    out[5] = st.st_dev;
    out[6] = st.st_ino;
    out[7] = !faccessat(fd,"",W_OK| (S_ISDIR(st.st_mode)? X_OK:0),AT_EMPTY_PATH|AT_EACCESS);
    return 0;
}
int hf_space(int fd, uint64_t *out, size_t n) {
    struct statvfs st;
    if (n < 2 || fstatvfs(fd,&st)) return -1;
    out[0] = st.f_blocks * st.f_frsize;
    out[1] = st.f_bavail * st.f_frsize;
    return 0;
}
// Describe an entry that cannot be opened: links, other mounts, special files.
int hf_peek(int fd, const uint8_t *s, size_t len, int64_t *out, size_t n) {
    char p[PATH_MAX];
    struct stat st;
    if (n < 8 || path(p,s,len) || strchr(p,'/')) return -1;
    if (fstatat(fd,p,&st,AT_SYMLINK_NOFOLLOW)) return errno == ENOENT ? -2 : -1;
    out[1] = st.st_size;
    out[5] = st.st_dev;
    out[6] = st.st_ino;
    return S_ISDIR(st.st_mode) ? 2 : S_ISREG(st.st_mode) ? 1 : 0;
}
uintptr_t hf_dir(int fd) {
    int d = openat(fd,".",O_RDONLY|O_DIRECTORY|O_CLOEXEC);
    if (d < 0) return 0;
    DIR *dir = fdopendir(d);
    if (!dir) close(d);
    return (uintptr_t)dir;
}
void hf_end(uintptr_t d) { closedir((DIR*)d); }
int hf_next(uintptr_t d, uint8_t *buf, size_t n) {
    errno = 0;
    struct dirent *e = readdir((DIR*)d);
    if (!e) return errno ? -1 : 0;
    size_t len = strlen(e->d_name);
    if (len > n) return -1;
    memcpy(buf,e->d_name,len);
    return len;
}
int64_t hf_read(int fd, uint8_t *buf, size_t n, uint64_t at) {
    return pread(fd,buf,n,at);
}
int64_t hf_write(int fd, const uint8_t *buf, size_t n) { return write(fd,buf,n); }
int hf_temp(int fd) { return openat(fd,".",O_TMPFILE|O_WRONLY|O_CLOEXEC,0600); }
int hf_sync(int fd) { return fsync(fd); }
static int leaf(char *out, const uint8_t *s, size_t n) {
    return path(out,s,n) || strchr(out,'/') || !strcmp(out,".") || !strcmp(out,"..");
}
int hf_link(int fd, int dest, const uint8_t *s, size_t n) {
    char p[PATH_MAX], src[64];
    if (leaf(p,s,n)) return -1;
    snprintf(src,sizeof src,"/proc/self/fd/%d",fd);
    return linkat(AT_FDCWD,src,dest,p,AT_SYMLINK_FOLLOW);
}
int hf_mkdir(int fd, const uint8_t *s, size_t n) {
    char p[PATH_MAX];
    return leaf(p,s,n) ? -1 : mkdirat(fd,p,0700);
}
int hf_unlink(int fd, const uint8_t *s, size_t n, int dir) {
    char p[PATH_MAX];
    return leaf(p,s,n) ? -1 : unlinkat(fd,p,dir ? AT_REMOVEDIR : 0);
}
int hf_rename(int fd, const uint8_t *s, size_t n, int dest, const uint8_t *t, size_t m) {
    char p[PATH_MAX], q[PATH_MAX];
    if (leaf(p,s,n) || leaf(q,t,m)) return -1;
    return renameat2(fd,p,dest,q,RENAME_NOREPLACE);
}
// Observe cancellation while copying and before publishing a private inode.
int hf_gone(int fd) {
    struct pollfd p = { .fd = fd, .events = POLLRDHUP };
    int rc;
    do { rc = poll(&p,1,0); } while (rc < 0 && errno == EINTR);
    return rc != 0;
}
// The socket has a single writer. Wait before each nonblocking file send
// rather than restarting SO_SNDTIMEO inside a blocking send-all loop.
int hf_writable(int fd) {
    struct pollfd p = { .fd = fd, .events = POLLOUT };
    return poll(&p,1,5000) == 1 && p.revents == POLLOUT;
}
int hf_timeout(int fd) {
    struct timeval r = { .tv_sec = 2 }, w = { .tv_sec = 5 };
    return setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&r,sizeof r) ||
           setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&w,sizeof w);
}
// The only permitted mount transitions are the three literal startup leaves.
// Fixture mode permits no transitions. Production requires independent devices,
// not three bind aliases, and isolates private state and token from all three.
static int identity(int fd,struct statx *s) {
    return statx(fd,"",AT_EMPTY_PATH,STATX_INO|STATX_MNT_ID,s) ||
        (s->stx_mask & (STATX_INO|STATX_MNT_ID)) != (STATX_INO|STATX_MNT_ID);
}
static int device(struct statx *a,struct statx *b) {
    return a->stx_dev_major==b->stx_dev_major && a->stx_dev_minor==b->stx_dev_minor;
}
int hf_roots(int parent,int key,int a,int b,int c,int strict) {
    struct statx root,secret,d[3];
    int fds[]={a,b,c};
    if (identity(parent,&root) || identity(key,&secret)) return -1;
    for (int i=0;i<3;i++) {
        if (identity(fds[i],d+i)) return -1;
        if (!strict && root.stx_mnt_id!=d[i].stx_mnt_id) return -1;
        if (strict && (root.stx_mnt_id==d[i].stx_mnt_id || device(&root,d+i) || device(&secret,d+i))) return -1;
        for (int j=0;j<i;j++) if (device(d+i,d+j) && (strict || d[i].stx_ino==d[j].stx_ino)) return -1;
    }
    umask(0077);
    return 0;
}
int hf_current(int parent,const uint8_t *s,size_t n,int fd,int volume) {
    int now=hf_open(parent,s,n,0,volume);
    if (now<0) return 0;
    struct statx a,b;
    int same=!identity(now,&a) && !identity(fd,&b) && a.stx_mnt_id==b.stx_mnt_id &&
        device(&a,&b) && a.stx_ino==b.stx_ino;
    close(now);
    return same;
}
int hf_permit(int fd,int write) {
    struct stat st;
    return !fstat(fd,&st) && !faccessat(fd,"",(write?W_OK:R_OK)|(S_ISDIR(st.st_mode)?X_OK:0),AT_EMPTY_PATH|AT_EACCESS);
}
int hf_absent(int fd,const uint8_t *s,size_t n) {
    struct stat st;
    char p[PATH_MAX];
    return !leaf(p,s,n) && fstatat(fd,p,&st,AT_SYMLINK_NOFOLLOW)<0 && errno==ENOENT;
}
