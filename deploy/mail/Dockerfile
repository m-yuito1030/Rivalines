# The site's own mail sender: Postfix (queue and delivery) and OpenDKIM (signature). It only sends; it never receives mail from outside.
FROM alpine:3.22
RUN apk add --no-cache postfix opendkim opendkim-utils openssl ca-certificates sed
COPY start.sh /usr/local/bin/start
COPY show-dns.sh /usr/local/bin/show-dns
RUN chmod 755 /usr/local/bin/start /usr/local/bin/show-dns
CMD ["start"]
