// Credential storage, explicit wipes, and established library adapters.
#define _GNU_SOURCE
#include <crypt.h>
#include <sodium/utils.h>
#include <stdint.h>
#include <string.h>

static char hash[61];
static uint8_t username[128];
static size_t username_len;
void hf_wipe(uint8_t *buf,size_t len) { explicit_bzero(buf,len); }
void hf_login_clear(void) {
    username_len=0;
    explicit_bzero(hash,sizeof hash);
    explicit_bzero(username,sizeof username);
}
// Report whether libxcrypt accepts the setting and whether empty text matches.
int hf_bcrypt_probe(const uint8_t *setting,size_t len) {
    if (len!=60 || memchr(setting,0,len)) return 0;
    char candidate[61]={0};
    memcpy(candidate,setting,len);
    struct crypt_data state={0};
    char *result=crypt_r("",candidate,&state);
    int accepted=result && strlen(result)==60 && !memcmp(result,candidate,29);
    int empty_match=accepted && !sodium_memcmp(result,candidate,60);
    explicit_bzero(&state,sizeof state);
    explicit_bzero(candidate,sizeof candidate);
    return accepted | (empty_match<<1);
}
int hf_login_store(const uint8_t *user,size_t n,const uint8_t *setting,size_t len) {
    if (!n || n>sizeof username || len!=60 || memchr(setting,0,len)) return 0;
    memcpy(hash,setting,len);
    hash[len]='\0';
    memcpy(username,user,n);
    username_len=n;
    return 1;
}
int hf_bcrypt_match(const uint8_t *user,size_t n,const uint8_t *password,size_t m) {
    if (!username_len || !m || m>72 || memchr(password,0,m)) return 0;
    char plain[73]={0};
    memcpy(plain,password,m);
    struct crypt_data state={0};
    char *result=crypt_r(plain,hash,&state);
    explicit_bzero(plain,sizeof plain);
    int ok=result && strlen(result)==60 && !sodium_memcmp(result,hash,60);
    explicit_bzero(&state,sizeof state);
    int known_user=n==username_len && !memcmp(user,username,n);
    return ok | (known_user<<1);
}
