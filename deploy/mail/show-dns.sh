#!/bin/sh
# Prints the DNS records to add for this mail sender
set -eu
P=$(tr -d '\n\t ' < /keys/rivalines.txt | grep -o '"p=.*' | sed 's/;.*//; s/).*//; s/"//g')
IP=$(getent ahostsv4 "$MAIL_DOMAIN" | awk 'NR==1{print $1}')
IP=${IP:-VPSのIPアドレス}
cat <<TXT
種類: TXT  名前: rivalines._domainkey.$MAIL_DOMAIN
値: v=DKIM1; k=rsa; $P

種類: TXT  名前: $MAIL_DOMAIN(SPF。すでに v=spf1 で始まる値があるときは、増やさずに、その値へ ip4:$IP を足す)
値: v=spf1 ip4:$IP ~all

種類: TXT  名前: _dmarc.$MAIL_DOMAIN
値: v=DMARC1; p=none

逆引き(VPS のコントロールパネルで設定): $IP → $MAIL_DOMAIN
TXT
