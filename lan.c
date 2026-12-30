// IPv4, interface and listener metadata from Linux; admission is in Blood.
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

static int text(char *out, size_t cap, const uint8_t *s, size_t n) {
    if (!n || n >= cap || memchr(s,0,n)) return 0;
    memcpy(out,s,n);
    out[n]=0;
    return 1;
}
uint32_t hf_ipv4(const uint8_t *s,size_t n) {
    char buf[INET_ADDRSTRLEN];
    struct in_addr ip;
    return text(buf,sizeof buf,s,n) && inet_pton(AF_INET,buf,&ip)==1 ? ntohl(ip.s_addr) : 0;
}
uint32_t hf_endpoint(int fd,int peer) {
    struct sockaddr_in s={0};
    socklen_t n=sizeof s;
    if ((peer ? getpeername(fd,(struct sockaddr *)&s,&n) : getsockname(fd,(struct sockaddr *)&s,&n)) ||
        n!=sizeof s || s.sin_family!=AF_INET) return 0;
    return ntohl(s.sin_addr.s_addr);
}
// Get the first IPv4 record for this device/address, including its actual mask.
int hf_interface(const uint8_t *name,size_t n,uint32_t ip,uint32_t *out,size_t count) {
    char dev[IFNAMSIZ];
    if (count<4 || !text(dev,sizeof dev,name,n)) return 0;
    unsigned index=if_nametoindex(dev);
    if (!index) return 0;
    int sock=socket(AF_INET,SOCK_DGRAM|SOCK_CLOEXEC,0);
    if (sock<0) return 0;
    struct ifreq req={0};
    memcpy(req.ifr_name,dev,n+1);
    int rc=ioctl(sock,SIOCGIFHWADDR,&req);
    close(sock);
    struct ifaddrs *list=NULL;
    if (rc || getifaddrs(&list)) return 0;
    int found=0;
    for (struct ifaddrs *i=list;i;i=i->ifa_next) {
        if (!i->ifa_name || strcmp(dev,i->ifa_name) || !i->ifa_addr ||
            i->ifa_addr->sa_family!=AF_INET ||
            ntohl(((struct sockaddr_in *)i->ifa_addr)->sin_addr.s_addr)!=ip) continue;
        if (i->ifa_netmask && i->ifa_netmask->sa_family==AF_INET) {
            out[0]=index;
            out[1]=req.ifr_hwaddr.sa_family==ARPHRD_ETHER;
            out[2]=i->ifa_flags;
            out[3]=ntohl(((struct sockaddr_in *)i->ifa_netmask)->sin_addr.s_addr);
            found=1;
        }
        break;
    }
    freeifaddrs(list);
    return found;
}
int hf_bind_device(int fd,const uint8_t *name,size_t n) {
    char dev[IFNAMSIZ];
    return text(dev,sizeof dev,name,n) && setsockopt(fd,SOL_SOCKET,SO_BINDTODEVICE,dev,n+1)==0;
}
int hf_bound_device(int fd,uint8_t *name,size_t cap) {
    if (cap<IFNAMSIZ) return 0;
    socklen_t n=IFNAMSIZ;
    if (getsockopt(fd,SOL_SOCKET,SO_BINDTODEVICE,name,&n) || !n || n>IFNAMSIZ || name[n-1]) return 0;
    return n-1;
}
uint32_t hf_ifindex(const uint8_t *name,size_t n) {
    char dev[IFNAMSIZ];
    return text(dev,sizeof dev,name,n) ? if_nametoindex(dev) : 0;
}
int hf_poll_ready(int app,int health,int tailnet) {
    struct pollfd p[3]={{app,POLLIN,0},{health,POLLIN,0},{tailnet,POLLIN,0}};
    int rc;
    do { rc=poll(p,3,-1); } while (rc<0 && errno==EINTR);
    if (rc<=0) return 0;
    int ready=0;
    for (unsigned i=0;i<3;i++) if (p[i].revents==POLLIN) ready|=1<<i;
    return ready;
}
