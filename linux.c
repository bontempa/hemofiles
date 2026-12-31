// Linux operations unavailable as descriptor-relative calls in Blood.
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <signal.h>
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
#include <sys/sysmacros.h>
#include <sys/statvfs.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <sys/vfs.h>
#include <unistd.h>

static int path(char *out, const uint8_t *s, size_t n) {
    if (!n || n >= PATH_MAX || memchr(s, 0, n)) return -1;
    memcpy(out, s, n);
    out[n] = 0;
    return 0;
}

// Absolute or relative host paths only at startup. Below a volume never
// cross a mount boundary (including bind mounts), even during resolution.
int hf_open(int parent, const uint8_t *s, size_t n, int dir) {
    char p[PATH_MAX];
    if (path(p,s,n)) return -1;
    struct open_how how = {
        .flags = O_CLOEXEC | (dir ? O_DIRECTORY | O_RDONLY : O_PATH),
        .resolve = RESOLVE_NO_SYMLINKS | (parent < 0 ? 0 : RESOLVE_BENEATH | RESOLVE_NO_XDEV)
    };
    return syscall(SYS_openat2,parent < 0 ? AT_FDCWD : parent,p,&how,sizeof how);
}
static int leaf(char *out,const uint8_t *s,size_t n);
// One leaf, resolved relative to the pinned parent. Blood owns the allowlist.
int hf_open_mount_leaf(int parent,const uint8_t *s,size_t n,int dir) {
    char p[PATH_MAX];
    if (parent<0 || leaf(p,s,n)) return -1;
    struct open_how how = {
        .flags = O_CLOEXEC | (dir ? O_DIRECTORY | O_RDONLY : O_PATH),
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS
    };
    return syscall(SYS_openat2,parent,p,&how,sizeof how);
}
int hf_lock(int fd) { return flock(fd,LOCK_EX|LOCK_NB)==0; }
void hf_private_umask(void) { umask(0077); }
void hf_close(int fd) { close(fd); }

// The download child owns the lease and checks for a pending break before
// emitting any freshly read bytes. Its SIGIO disposition does not affect the
// acceptor or other workers. Closing the descriptor releases the lease.
uint32_t hf_fs_type(int fd) {
    struct statfs fs;
    return fstatfs(fd,&fs) ? 0 : (uint32_t)fs.f_type;
}
int hf_lease_read(int fd) {
    if (signal(SIGIO,SIG_IGN)==SIG_ERR || fcntl(fd,F_SETOWN,getpid())<0) return 0;
    return fcntl(fd,F_SETLEASE,F_RDLCK)==0;
}
int hf_lease_valid(int fd) { return fcntl(fd,F_GETLEASE)==F_RDLCK; }
void hf_lease_drop(int fd) { (void)fcntl(fd,F_SETLEASE,F_UNLCK); }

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
// Resolve one leaf below a pinned directory and read its metadata without
// allocating a descriptor. Mount membership, symlink refusal and effective
// access are checked explicitly; fall back to the descriptor path if statx
// cannot report the mount id.
static int leaf_fallback(int fd, const char *p, int access, int64_t *out) {
    struct open_how how = {
        .flags = O_CLOEXEC | O_PATH,
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV
    };
    int child = syscall(SYS_openat2,fd,p,&how,sizeof how);
    if (child < 0) return errno == ENOENT ? -2 : -1;
    struct stat st;
    if (fstat(child,&st)) { close(child); return -1; }
    int kind = S_ISDIR(st.st_mode) ? 2 : S_ISREG(st.st_mode) ? 1 : 0;
    out[0] = kind;
    out[1] = st.st_size;
    out[2] = st.st_mtime;
    out[3] = st.st_nlink;
    out[4] = st.st_mode & 0777;
    out[5] = st.st_dev;
    out[6] = st.st_ino;
    out[7] = access ? !faccessat(child,"",W_OK|(S_ISDIR(st.st_mode)?X_OK:0),AT_EMPTY_PATH|AT_EACCESS) : 0;
    close(child);
    return kind;
}
int hf_leaf_stat(int fd, const uint8_t *s, size_t len, uint64_t mount, int access, int64_t *out, size_t n) {
    char p[PATH_MAX];
    if (n < 8 || leaf(p,s,len)) return -1;
    struct statx st;
    unsigned want = STATX_BASIC_STATS | STATX_MNT_ID;
    if (statx(fd,p,AT_SYMLINK_NOFOLLOW|AT_STATX_SYNC_AS_STAT,want,&st)) {
        if (errno == ENOENT) return -2;
        if (errno == ENOSYS || errno == EINVAL) return leaf_fallback(fd,p,access,out);
        return -1;
    }
    unsigned need = STATX_TYPE|STATX_MODE|STATX_NLINK|STATX_INO|STATX_SIZE|STATX_MTIME|STATX_MNT_ID;
    if ((st.stx_mask & need) != need) return leaf_fallback(fd,p,access,out);
    if (st.stx_mnt_id != mount) return -3;
    int kind = S_ISDIR(st.stx_mode) ? 2 : S_ISREG(st.stx_mode) ? 1 : 0;
    out[0] = kind;
    out[1] = st.stx_size;
    out[2] = st.stx_mtime.tv_sec;
    out[3] = st.stx_nlink;
    out[4] = st.stx_mode & 0777;
    out[5] = (int64_t)makedev(st.stx_dev_major,st.stx_dev_minor);
    out[6] = st.stx_ino;
    out[7] = access ? faccessat(fd,p,W_OK|(kind == 2 ? X_OK : 0),AT_EACCESS|AT_SYMLINK_NOFOLLOW) == 0 : 0;
    return kind;
}
int hf_space(int fd, uint64_t *out, size_t n) {
    struct statvfs st;
    if (n < 3 || fstatvfs(fd,&st)) return -1;
    uint64_t blocks = st.f_blocks, available = st.f_bavail, unit = st.f_frsize;
    if (!unit || st.f_bfree > blocks || blocks > UINT64_MAX / unit ||
        available > UINT64_MAX / unit) return -1;
    out[0] = blocks * unit;
    out[1] = available * unit;
    // f_bfree includes reserved blocks; f_bavail is the caller's usable space.
    out[2] = (blocks - st.f_bfree) * unit;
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
// Three fields from one descriptor statx: mount ID, device, inode.
int hf_identity(int fd,uint64_t *out,size_t n) {
    struct statx s;
    unsigned want=STATX_INO|STATX_MNT_ID;
    if (n<3 || statx(fd,"",AT_EMPTY_PATH,want,&s) || (s.stx_mask&want)!=want) return 0;
    out[0]=s.stx_mnt_id;
    out[1]=((uint64_t)s.stx_dev_major<<32)|s.stx_dev_minor;
    out[2]=s.stx_ino;
    return 1;
}
// Regular-file kind, full mode, owner match, links, size, device, inode.
int hf_private_info(int fd,int64_t *out,size_t n) {
    struct stat s;
    if (n<7 || fstat(fd,&s)) return 0;
    out[0]=S_ISREG(s.st_mode);
    out[1]=s.st_mode&07777;
    out[2]=s.st_uid==geteuid();
    out[3]=s.st_nlink;
    out[4]=s.st_size;
    out[5]=s.st_dev;
    out[6]=s.st_ino;
    return 1;
}
int hf_access(int fd,int write) {
    struct stat st;
    return !fstat(fd,&st) && !faccessat(fd,"",(write?W_OK:R_OK)|(S_ISDIR(st.st_mode)?X_OK:0),AT_EMPTY_PATH|AT_EACCESS);
}
int hf_leaf_state(int fd,const uint8_t *s,size_t n) {
    struct stat st;
    char p[PATH_MAX];
    if (leaf(p,s,n)) return -1;
    if (fstatat(fd,p,&st,AT_SYMLINK_NOFOLLOW)==0) return 1;
    return errno==ENOENT ? 0 : -1;
}

// Kernel-assisted transfer fast paths. Both return bytes moved (0 at EOF).
// Negative codes tell Blood whether to use its 64 KiB read/write fallback:
// -1 unsupported for this pair, -2 socket timeout/break (upload), -3 I/O.
int64_t hf_transfer_copy_range(int src, int dst, uint64_t offset, uint64_t len) {
    if (!len) return 0;
    if (offset > (uint64_t)INT64_MAX || len > (uint64_t)SSIZE_MAX) return -1;
    loff_t at = (loff_t)offset;
    ssize_t n;
    do {
        n = copy_file_range(src,&at,dst,NULL,(size_t)len,0);
    } while (n < 0 && errno == EINTR);
    if (n >= 0) return (int64_t)n;
    if (errno == EXDEV || errno == EINVAL || errno == ENOSYS ||
        errno == EOPNOTSUPP || errno == EPERM || errno == EACCES) return -1;
    return -3;
}
// splice needs one pipe endpoint. The worker handles one request per process,
// so a reusable private pipe avoids setup per chunk and closes at worker exit.
static int transfer_pipe[2] = {-1,-1};
int64_t hf_transfer_splice(int src, int dst, uint64_t len) {
    if (!len) return 0;
    if (len > 1048576) len = 1048576;
    if (transfer_pipe[0] < 0) {
        if (pipe2(transfer_pipe,O_CLOEXEC) != 0) return -1;
        (void)fcntl(transfer_pipe[0],F_SETPIPE_SZ,1048576);
    }
    ssize_t got;
    do {
        got = splice(src,NULL,transfer_pipe[1],NULL,(size_t)len,SPLICE_F_MOVE);
    } while (got < 0 && errno == EINTR);
    if (got == 0) return 0;
    if (got < 0) {
        if (errno == EAGAIN || errno == EWOULDBLOCK || errno == ETIMEDOUT ||
            errno == ECONNRESET || errno == ENOTCONN || errno == EPIPE) return -2;
        if (errno == EINVAL || errno == ENOSYS || errno == EOPNOTSUPP ||
            errno == EPERM || errno == EACCES || errno == EXDEV) return -1;
        return -3;
    }
    size_t left = (size_t)got;
    while (left > 0) {
        ssize_t put;
        do {
            put = splice(transfer_pipe[0],NULL,dst,NULL,left,SPLICE_F_MOVE);
        } while (put < 0 && errno == EINTR);
        if (put <= 0) break;
        left -= (size_t)put;
    }
    if (left > 0) {
        // The bytes already left the socket. Finish from the pipe with plain
        // read/write rather than dropping them or retrying a socket receive.
        char buf[65536];
        while (left > 0) {
            size_t take = left < sizeof buf ? left : sizeof buf;
            ssize_t r;
            do { r = read(transfer_pipe[0],buf,take); } while (r < 0 && errno == EINTR);
            if (r <= 0) return -3;
            size_t off = 0;
            while (off < (size_t)r) {
                ssize_t w;
                do { w = write(dst,buf+off,(size_t)r-off); } while (w < 0 && errno == EINTR);
                if (w <= 0) return -3;
                off += (size_t)w;
            }
            left -= (size_t)r;
        }
    }
    return (int64_t)got;
}
