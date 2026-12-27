// Single local account. libxcrypt handles all bcrypt parsing and computation.
#define _GNU_SOURCE
#include <crypt.h>
#include <sodium/utils.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static char hash[61];
static uint8_t username[129];
static size_t username_len;

int hf_load(int fd) {
    struct stat st;
    char buf[192];
    if (fstat(fd,&st) || !S_ISREG(st.st_mode) || (st.st_mode & 07777)!=0400 ||
        st.st_nlink!=1 || st.st_uid!=geteuid() || st.st_size<63 || st.st_size>190 ||
        pread(fd,buf,sizeof buf,0)!=st.st_size || buf[st.st_size-1]!='\n') return 0;
    size_t len=st.st_size-62;
    if (buf[len]!='\n') return 0;
    for (size_t i=0;i<len;i++) if ((unsigned char)buf[i]<33 || (unsigned char)buf[i]>126) return 0;
    const char *h=buf+len+1;
    if (memcmp(h,"$2",2) || !h[2] || !strchr("aby",h[2]) || h[3]!='$' || h[4]!='1' ||
        h[5]<'0' || h[5]>'4' || h[6]!='$') return 0;
    for (int i=7;i<60;i++) if (!h[i] || !strchr("./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",h[i])) return 0;
    memcpy(hash,h,60);
    explicit_bzero(buf+len+1,60);
    struct crypt_data state={0};
    char *result=crypt_r("",hash,&state);
    int ok=result && strlen(result)==60 && !memcmp(result,hash,29) && strcmp(result,hash);
    explicit_bzero(&state,sizeof state);
    if (!ok) return 0;
    memcpy(username,buf,len);
    username_len=len;
    return 1;
}
int hf_password(const uint8_t *user,size_t n,const uint8_t *password,size_t m) {
    if (!username_len || !m || m>72 || memchr(password,0,m)) return 0;
    char plain[73]={0};
    memcpy(plain,password,m);
    struct crypt_data state={0};
    char *result=crypt_r(plain,hash,&state);
    explicit_bzero(plain,sizeof plain);
    int ok=result && strlen(result)==60 && !sodium_memcmp(result,hash,60);
    explicit_bzero(&state,sizeof state);
    return ok && n==username_len && !memcmp(user,username,n);
}
