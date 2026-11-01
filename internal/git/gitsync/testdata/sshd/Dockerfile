# 測試用的拋棄式 sshd + git：只給 internal/git/gitsync 的 SSH 測試使用（見 transport_ssh_test.go）。
FROM alpine:latest
RUN apk add --no-cache openssh git \
 && adduser -D -s /bin/sh git \
 && echo "git:$(head -c 24 /dev/urandom | base64)" | chpasswd \
 && mkdir -p /home/git/.ssh \
 && chown -R git:git /home/git \
 && chmod 700 /home/git/.ssh
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 22
ENTRYPOINT ["/entrypoint.sh"]
