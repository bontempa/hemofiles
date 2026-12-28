// Only fork the single-threaded acceptor, after auth. No worker may accept,
// rotate sessions, manage the index, or return to the parent event loop.
#define _GNU_SOURCE
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <stdio.h>
#include <unistd.h>
#include <errno.h>

// Codec limits are per buffer. Bound aggregate growth in each read worker
// as well, without charging the inherited session's address space twice.
static int limit_reader(void) {
    struct rlimit limit;
    long pages, size=sysconf(_SC_PAGESIZE);
    FILE *stat=fopen("/proc/self/statm","r");
    if (!stat) return -1;
    int ok=fscanf(stat,"%ld",&pages);
    fclose(stat);
    if (ok!=1 || pages<0 || size<=0 || getrlimit(RLIMIT_AS,&limit)) return -1;
    rlim_t cap=(rlim_t)pages*size+224*1024*1024;
    if (limit.rlim_cur<=cap) return 0;
    limit.rlim_cur=cap;
    return setrlimit(RLIMIT_AS,&limit);
}

static pid_t jobs[5]; // first slot is the sole writer
static void reap(void) {
    for (int i=0;i<5;i++) if (jobs[i]) {
        pid_t r=waitpid(jobs[i],NULL,WNOHANG);
        if (r>0 || (r<0 && errno==ECHILD)) jobs[i]=0;
    }
}
void hf_revoke(void) {
    reap();
    for (int i=0;i<5;i++) if (jobs[i]) kill(jobs[i],SIGKILL);
}
int hf_job(int listener,int health,int tailnet,int mode) {
    reap();
    // A client may receive the reply just before its worker exits.
    if (mode!=2) {
        for (int n=0;jobs[0] && n<30;n++) { usleep(1000); reap(); }
        if (jobs[0]) return -1;
    }
    if (!mode) return 0;
    int i=mode==2 ? 1 : 0;
    while (i<5 && jobs[i]) i++;
    if (i==5) return -1;
    pid_t parent=getpid(), pid=fork();
    if (pid<0) return -1;
    if (!pid) {
        close(listener);
        if (health>=0) close(health);
        if (tailnet>=0) close(tailnet);
        if (prctl(PR_SET_PDEATHSIG,SIGKILL) || getppid()!=parent) _exit(1);
        if (mode==2 && limit_reader()) _exit(1);
        return 1;
    }
    jobs[i]=pid;
    return 2;
}
void hf_finish(void) { _exit(0); }
