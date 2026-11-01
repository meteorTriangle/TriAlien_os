#!/bin/sh
# 每次啟動都產生新的主機金鑰（測試用它驗證「主機金鑰變更會被拒絕」），並只接受環境變數中的公鑰。
set -e
ssh-keygen -A >/dev/null
printf '%s\n' "$AUTHORIZED_KEY" > /home/git/.ssh/authorized_keys
chown git:git /home/git/.ssh/authorized_keys
chmod 600 /home/git/.ssh/authorized_keys
su git -c 'git init --bare -b main /home/git/repo.git' >/dev/null
exec /usr/sbin/sshd -D -e -o PasswordAuthentication=no -o PermitRootLogin=no -o AllowUsers=git
