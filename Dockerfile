FROM ubuntu:24.04

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl libcrypt1 libsodium23 openssl tini \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o 10001 -g 10001 /state

ARG SOURCE_REVISION
LABEL org.opencontainers.image.source="https://github.com/bontempa/hemofiles" \
      org.opencontainers.image.revision="$SOURCE_REVISION"

WORKDIR /app
COPY --chmod=0755 hemofiles entrypoint /app/
COPY LICENSE THIRD_PARTY.md SOURCE_REVISION /app/
COPY web/ /app/web/
COPY hemocore/ /app/hemocore/
ENV HOME=/state
USER 10001:10001
EXPOSE 8765
ENTRYPOINT ["/usr/bin/tini", "--", "/app/entrypoint"]
