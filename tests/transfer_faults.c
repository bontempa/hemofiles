// Test-only syscall faults selected by sentinel files in disposable folders.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

// Hemofiles sets the receive timeout on the accepted socket before forking
// the transfer worker. The worker inherits this request's descriptor.
static int client = -1;
int setsockopt(int fd, int level, int option, const void *value, socklen_t len) {
    int (*real_setsockopt)(int, int, int, const void *, socklen_t) = dlsym(RTLD_NEXT, "setsockopt");
    if (level == SOL_SOCKET && option == SO_RCVTIMEO) client = fd;
    return real_setsockopt(fd,level,option,value,len);
}

int mkdirat(int fd, const char *name, mode_t mode) {
    int (*real_mkdirat)(int, const char *, mode_t) = dlsym(RTLD_NEXT, "mkdirat");
    if (!strncmp(name, ".hf-recovery-", 13) && faccessat(fd,".fixture-deny-recovery",F_OK,0)==0) {
        errno = EACCES;
        return -1;
    }
    int rc = real_mkdirat(fd,name,mode);
    if (rc==0 && !strncmp(name,".hf-stage-",10) && faccessat(fd,".fixture-pause-stage",F_OK,0)==0) {
        // The real stage exists but cannot be published until the test releases it.
        int observed = 0;
        for (int i=0; i<2000 && faccessat(fd,".fixture-release-stage",F_OK,0)!=0; i++) {
            struct pollfd peer = { .fd = client, .events = POLLRDHUP };
            if (!observed && poll(&peer,1,0)==1 && (peer.revents & (POLLRDHUP|POLLHUP|POLLERR))) {
                int marker = openat(fd,".fixture-peer-closed",O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600);
                if (marker >= 0) { close(marker); observed = 1; }
            }
            usleep(5000);
        }
    }
    return rc;
}
