// Only fork the single-threaded acceptor, after auth. No worker may accept,
// rotate sessions, manage the index, or return to the parent event loop.
#define _GNU_SOURCE
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <stdio.h>
#include <stdint.h>
#include <unistd.h>
#include <errno.h>

// Codec limits are per buffer. Bound aggregate growth in each read worker
// as well, without charging the inherited session's address space twice.
static int limit_reader(uint64_t budget) {
    struct rlimit limit;
    long pages, size=sysconf(_SC_PAGESIZE);
    FILE *stat=fopen("/proc/self/statm","r");
    if (!stat) return -1;
    int ok=fscanf(stat,"%ld",&pages);
    fclose(stat);
    if (ok!=1 || pages<0 || size<=0 || getrlimit(RLIMIT_AS,&limit)) return -1;
    if ((uint64_t)pages > (UINT64_MAX-budget)/(uint64_t)size) return -1;
    rlim_t cap=(uint64_t)pages*(uint64_t)size+budget;
    if (limit.rlim_cur<=cap) return 0;
    limit.rlim_cur=cap;
    return setrlimit(RLIMIT_AS,&limit);
}

int hf_child_done(int32_t pid) {
    if (pid<=0) return 0;
    pid_t r=waitpid(pid,NULL,WNOHANG);
    return r>0 || (r<0 && errno==ECHILD);
}
void hf_child_kill(int32_t pid) { if (pid>0) kill(pid,SIGKILL); }
void hf_child_pause(uint32_t us) { usleep(us); }
int32_t hf_child_start(int32_t listener,int32_t health,int32_t tailnet,uint64_t budget) {
    pid_t parent=getpid(), pid=fork();
    if (pid<0) return -1;
    if (!pid) {
        close(listener);
        if (health>=0) close(health);
        if (tailnet>=0) close(tailnet);
        if (prctl(PR_SET_PDEATHSIG,SIGKILL) || getppid()!=parent) _exit(1);
        if (budget!=0 && limit_reader(budget)) _exit(1);
    }
    return pid;
}
void hf_finish(void) { _exit(0); }
