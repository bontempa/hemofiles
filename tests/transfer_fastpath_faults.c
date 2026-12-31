// Test-only syscall shims for the kernel-assisted transfer paths.
// Modes are selected by HF_FAULT_COPY / HF_FAULT_SPLICE; HF_FAULT_LOG receives
// one marker line proving which path (and fallback) a worker exercised.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

static int marked_copy, marked_copy_fallback, marked_splice, marked_mmap, copy_calls, mmap_calls;
static void mark_once(int *flag, const char *line) {
    if (*flag) return;
    *flag = 1;
    const char *path = getenv("HF_FAULT_LOG");
    if (!path || !*path) return;
    int fd = open(path, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
    if (fd < 0) return;
    size_t n = strlen(line);
    if (write(fd, line, n) == (ssize_t)n) (void)write(fd, "\n", 1);
    close(fd);
}
static const char *mode(const char *name) {
    const char *v = getenv(name);
    return v && *v ? v : "";
}
static size_t limit(const char *name, size_t fallback) {
    const char *v = getenv(name);
    if (!v || !*v) return fallback;
    char *end = NULL;
    unsigned long n = strtoul(v, &end, 10);
    return end != v && n > 0 ? (size_t)n : fallback;
}

void *mmap(void *addr, size_t length, int prot, int flags, int fd, off_t offset) {
    static void *(*real)(void *, size_t, int, int, int, off_t);
    if (!real) real = dlsym(RTLD_NEXT, "mmap");
    if (fd >= 0) {
        const char *m = mode("HF_FAULT_MMAP");
        if (!strcmp(m, "unsupported")) {
            mark_once(&marked_mmap, "mmap-unsupported");
            errno = ENOSYS;
            return MAP_FAILED;
        }
        if (!strcmp(m, "later") && ++mmap_calls > (int)limit("HF_FAULT_MMAP_OK", 1)) {
            mark_once(&marked_mmap, "mmap-later-unsupported");
            errno = ENOSYS;
            return MAP_FAILED;
        }
    }
    return real(addr,length,prot,flags,fd,offset);
}

ssize_t copy_file_range(int src, off64_t *src_at, int dst, off64_t *dst_at,
                        size_t len, unsigned int flags) {
    static ssize_t (*real)(int, off64_t *, int, off64_t *, size_t, unsigned int);
    if (!real) real = dlsym(RTLD_NEXT, "copy_file_range");
    const char *m = mode("HF_FAULT_COPY");
    if (!strcmp(m, "exdev")) {
        mark_once(&marked_copy, "copy-file-range-exdev");
        errno = EXDEV;
        return -1;
    }
    if (!strcmp(m, "partial") && ++copy_calls > (int)limit("HF_FAULT_COPY_CALLS", 1)) {
        mark_once(&marked_copy_fallback, "copy-file-range-partial-fallback");
        errno = EINVAL;
        return -1;
    }
    if (!strcmp(m, "short") || !strcmp(m, "partial")) {
        size_t cap = limit("HF_FAULT_COPY_LIMIT", 37);
        if (len > cap) len = cap;
        mark_once(&marked_copy, !strcmp(m, "short") ? "copy-file-range-short" : "copy-file-range-partial");
    }
    ssize_t n = real(src, src_at, dst, dst_at, len, flags);
    if (n > 0 && m[0] == '\0') mark_once(&marked_copy, "copy-file-range");
    return n;
}

ssize_t splice(int src, loff_t *src_at, int dst, loff_t *dst_at, size_t len, unsigned int flags) {
    static ssize_t (*real)(int, loff_t *, int, loff_t *, size_t, unsigned int);
    if (!real) real = dlsym(RTLD_NEXT, "splice");
    const char *m = mode("HF_FAULT_SPLICE");
    if (!strcmp(m, "unsupported")) {
        mark_once(&marked_splice, "splice-unsupported");
        errno = EINVAL;
        return -1;
    }
    struct stat st;
    if (!strcmp(m, "drain") && !fstat(src, &st) && S_ISFIFO(st.st_mode)) {
        mark_once(&marked_splice, "splice-pipe-drain-fallback");
        errno = EINVAL;
        return -1;
    }
    if (!strcmp(m, "short")) {
        size_t cap = limit("HF_FAULT_SPLICE_LIMIT", 37);
        if (len > cap) len = cap;
        mark_once(&marked_splice, "splice-short");
    }
    ssize_t n = real(src, src_at, dst, dst_at, len, flags);
    if (n > 0 && m[0] == '\0') mark_once(&marked_splice, "splice");
    return n;
}
