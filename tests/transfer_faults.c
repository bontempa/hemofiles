// Test-only syscall faults selected by sentinel files in disposable folders.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int mkdirat(int fd, const char *name, mode_t mode) {
    int (*real_mkdirat)(int, const char *, mode_t) = dlsym(RTLD_NEXT, "mkdirat");
    if (!strncmp(name, ".hf-recovery-", 13) && faccessat(fd,".fixture-deny-recovery",F_OK,0)==0) {
        errno = EACCES;
        return -1;
    }
    int rc = real_mkdirat(fd,name,mode);
    if (rc==0 && !strncmp(name,".hf-stage-",10) && faccessat(fd,".fixture-pause-stage",F_OK,0)==0) {
        // The real stage exists but cannot be published until the test releases it.
        for (int i=0; i<2000 && faccessat(fd,".fixture-release-stage",F_OK,0)!=0; i++) usleep(5000);
    }
    return rc;
}
