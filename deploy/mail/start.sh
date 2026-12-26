#!/bin/sh
# Settings come from the environment: MAIL_DOMAIN (required), MAIL_RELAYHOST (optional), DKIM_BITS (2048)
set -eu
: "${MAIL_DOMAIN:?MAIL_DOMAIN is not set}"
SENDER="no-reply@$MAIL_DOMAIN"
KEYS=/keys
# The signing key is made once and kept in the volume: a new key would need a new DNS record
if [ ! -s "$KEYS/rivalines.private" ]; then
  opendkim-genkey -b "${DKIM_BITS:-2048}" -d "$MAIL_DOMAIN" -s rivalines -D "$KEYS"
fi
chown -R opendkim:opendkim "$KEYS"
chmod 700 "$KEYS"
chmod 600 "$KEYS/rivalines.private"

cat > /etc/opendkim.conf <<CONF
Syslog no
UserID opendkim
Socket inet:8891@127.0.0.1
Domain $MAIL_DOMAIN
Selector rivalines
KeyFile $KEYS/rivalines.private
Canonicalization relaxed/simple
Mode s
InternalHosts 0.0.0.0/0
OversignHeaders From
CONF
opendkim -x /etc/opendkim.conf

postconf -e \
  "maillog_file = /dev/stdout" \
  "myhostname = $MAIL_DOMAIN" \
  "mydestination =" \
  "local_transport = error:this server does not receive mail" \
  "alias_maps =" "alias_database =" \
  "inet_interfaces = all" \
  "inet_protocols = ipv4" \
  "relayhost = ${MAIL_RELAYHOST:-}" \
  "mynetworks = 127.0.0.0/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16" \
  "smtpd_relay_restrictions = permit_mynetworks, reject" \
  "smtpd_sender_restrictions = check_sender_access inline:{ $SENDER=OK }, reject" \
  "smtpd_recipient_restrictions = reject_non_fqdn_recipient, reject_unknown_recipient_domain, permit_mynetworks, reject" \
  "allow_percent_hack = no" "swap_bangpath = no" "resolve_numeric_domain = no" \
  "smtpd_recipient_limit = 1" \
  "smtpd_client_message_rate_limit = 30" "smtpd_client_event_limit_exceptions =" \
  "message_size_limit = 65536" \
  "smtp_tls_security_level = may" \
  "smtp_tls_CAfile = /etc/ssl/certs/ca-certificates.crt" \
  "smtpd_milters = inet:127.0.0.1:8891" \
  "milter_default_action = tempfail" \
  "minimal_backoff_time = 60s" "maximal_backoff_time = 600s" "queue_run_delay = 60s" \
  "maximal_queue_lifetime = 1h" "bounce_queue_lifetime = 0" \
  "transport_maps = inline:{ $SENDER=discard: }" \
  "notify_classes ="
# Addresses such as a%b.com@c.com are not read as another address (the server's limits count the address as it is written), and at most 30 mails a minute are taken.
# (A code is useless after 30 minutes, so nothing waits longer than an hour. Failure notices to the sender are thrown away: they hold players' addresses)

# The part of an address before the @ is masked in the log: only the domain and the other side's answer are needed to find a problem
trap 'postfix stop; exit 0' TERM INT
{ postfix start-fg 2>&1 | sed -u -E 's/[A-Za-z0-9._%+=-]+@/***@/g'; } &
wait $!
