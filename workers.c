// Only fork the single-threaded acceptor, after auth. No worker may accept,
// rotate sessions, manage the index, or return to the parent event loop.
#define _GNU_SOURCE
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include <errno.h>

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
        return 1;
    }
    jobs[i]=pid;
    return 2;
}
void hf_finish(void) { _exit(0); }
