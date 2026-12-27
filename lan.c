// Linux IPv4 boundary. Device assignment, inherited device and both socket
// endpoints are authoritative. Never derive trust from request headers.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <net/if_arp.h>
#include <poll.h>
#include <stdint.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>

static unsigned pinned_index;
static int usable(uint32_t ip, uint32_t mask) {
    uint32_t host = ip & ~mask;
    return host && host != ~mask &&
        (ip >> 24 == 10 || ip >> 20 == 0xac1 || ip >> 16 == 0xc0a8);
}
static int assigned(const char *dev, struct in_addr ip, uint32_t mask) {
    struct ifaddrs *list = NULL;
    unsigned index = if_nametoindex(dev);
    if (!index || (pinned_index && index != pinned_index)) return 0;
    int sock = socket(AF_INET, SOCK_DGRAM|SOCK_CLOEXEC, 0);
    if (sock < 0) return 0;
    struct ifreq req = {0};
    memcpy(req.ifr_name,dev,strlen(dev)+1);
    int ethernet = !ioctl(sock,SIOCGIFHWADDR,&req) && req.ifr_hwaddr.sa_family == ARPHRD_ETHER;
    close(sock);
    if (!ethernet || getifaddrs(&list)) return 0;
    int ok = 0;
    unsigned need = IFF_UP|IFF_BROADCAST|IFF_RUNNING;
    for (struct ifaddrs *i=list; i; i=i->ifa_next) {
        if (!i->ifa_name || strcmp(dev,i->ifa_name) || !i->ifa_addr ||
            i->ifa_addr->sa_family != AF_INET ||
            ((struct sockaddr_in *)i->ifa_addr)->sin_addr.s_addr != ip.s_addr) continue;
        ok = (i->ifa_flags & need) == need && !(i->ifa_flags & (IFF_LOOPBACK|IFF_POINTOPOINT)) &&
            i->ifa_netmask && i->ifa_netmask->sa_family == AF_INET &&
            ((struct sockaddr_in *)i->ifa_netmask)->sin_addr.s_addr == htonl(mask);
        break;
    }
    freeifaddrs(list);
    if (ok) pinned_index=index;
    return ok;
}
static int endpoint(int fd,int peer,struct in_addr *out) {
    struct sockaddr_in s={0};
    socklen_t n=sizeof s;
    if ((peer ? getpeername(fd,(struct sockaddr *)&s,&n) : getsockname(fd,(struct sockaddr *)&s,&n)) ||
        n!=sizeof s || s.sin_family!=AF_INET) return 0;
    *out=s.sin_addr;
    return 1;
}
int hf_local(int fd) {
    struct in_addr a,b;
    return endpoint(fd,0,&a) && endpoint(fd,1,&b) &&
        a.s_addr==htonl(INADDR_LOOPBACK) && b.s_addr==a.s_addr;
}
// phase 0 preflight, 1 restrict listener, 2 admit peer; zero means deny.
uint32_t hf_lan(int fd,const uint8_t *name,size_t n,const uint8_t *addr,size_t m,unsigned prefix,int phase) {
    char dev[IFNAMSIZ]={0}, text[INET_ADDRSTRLEN]={0};
    if (!n || n>=sizeof dev || !m || m>=sizeof text || memchr(name,0,n) || memchr(addr,0,m) ||
        prefix<16 || prefix>30) return 0;
    memcpy(dev,name,n); memcpy(text,addr,m);
    uint32_t mask=UINT32_MAX << (32-prefix);
    struct in_addr ip,local,remote;
    if (inet_pton(AF_INET,text,&ip)!=1 || !usable(ntohl(ip.s_addr),mask) || !assigned(dev,ip,mask)) return 0;
    if (phase==0) return fd==-1;
    if (!endpoint(fd,0,&local) || local.s_addr!=ip.s_addr) return 0;
    if (phase==1) return setsockopt(fd,SOL_SOCKET,SO_BINDTODEVICE,dev,n+1)==0;
    char bound[IFNAMSIZ]={0};
    socklen_t len=sizeof bound;
    if (phase!=2 || getsockopt(fd,SOL_SOCKET,SO_BINDTODEVICE,bound,&len) || len!=n+1 ||
        memcmp(bound,dev,len) || !endpoint(fd,1,&remote)) return 0;
    uint32_t src=ntohl(remote.s_addr), dst=ntohl(ip.s_addr);
    return usable(src,mask) && src!=dst && (src & mask)==(dst & mask) ? src : 0;
}
int hf_poll(int app,int health,int tailnet) {
    struct pollfd p[3]={{app,POLLIN,0},{health,POLLIN,0},{tailnet,POLLIN,0}};
    int rc;
    do { rc=poll(p,3,-1); } while (rc<0 && errno==EINTR);
    if (rc<=0) return -1;
    return p[1].revents==POLLIN ? 1 : p[0].revents==POLLIN ? 0 : p[2].revents==POLLIN ? 2 : -1;
}
