// Linux freebind listener and kernel-recorded handshake interface.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <stdint.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

int32_t hf_freebind_listen(uint32_t ip,uint16_t port) {
    struct sockaddr_in a={.sin_family=AF_INET,.sin_port=htons(port),.sin_addr={htonl(ip)}};
    int fd=socket(AF_INET,SOCK_STREAM|SOCK_CLOEXEC,0), on=1;
    if (fd<0) return -1;
    if (setsockopt(fd,SOL_SOCKET,SO_REUSEADDR,&on,sizeof on) ||
        setsockopt(fd,IPPROTO_IP,IP_FREEBIND,&on,sizeof on) ||
        bind(fd,(struct sockaddr *)&a,sizeof a) || listen(fd,64)) { close(fd); return -1; }
    return fd;
}
uint32_t hf_ingress(int fd) {
    int on=1;
    union { struct cmsghdr align; char bytes[CMSG_SPACE(sizeof(struct in_pktinfo))+64]; } data;
    socklen_t size=sizeof data.bytes;
    if (setsockopt(fd,IPPROTO_IP,IP_PKTINFO,&on,sizeof on) ||
        getsockopt(fd,IPPROTO_IP,IP_PKTOPTIONS,data.bytes,&size) || size>sizeof data.bytes) return 0;
    struct msghdr msg={.msg_control=data.bytes,.msg_controllen=size};
    for (struct cmsghdr *c=CMSG_FIRSTHDR(&msg);c;c=CMSG_NXTHDR(&msg,c)) {
        if (c->cmsg_level!=IPPROTO_IP || c->cmsg_type!=IP_PKTINFO) continue;
        struct in_pktinfo info;
        if (c->cmsg_len<CMSG_LEN(sizeof info) || c->cmsg_len>(size_t)(data.bytes+size-(char*)c)) return 0;
        memcpy(&info,CMSG_DATA(c),sizeof info);
        return info.ipi_ifindex>0 ? (uint32_t)info.ipi_ifindex : 0;
    }
    return 0;
}
