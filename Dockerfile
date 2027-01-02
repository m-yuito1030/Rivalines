FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
# The commit the image is built from (the signature of the build, docs/design/v3/K-app-shell.md 2.2). After npm ci, so a new value keeps its cache
ARG BUILD_COMMIT
COPY . .
RUN npm run build

FROM nginx:alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/conf.d/security-headers.inc
COPY --from=build /app/dist /usr/share/nginx/html

# The entrance (gateway): serves the portal (/) and the client of the main world (/live/).
# The client is built from the production code (placed elsewhere; `live` in the compose additional_contexts).
FROM node:22-alpine AS live-build
WORKDIR /app
COPY --from=live package.json package-lock.json ./
RUN npm ci
ARG BUILD_COMMIT
COPY --from=live . .
RUN npm run build

FROM nginx:alpine AS gateway
COPY deploy/nginx.gateway.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/conf.d/security-headers.inc
# The portal (/) also holds shared static files such as icons and the terms
COPY public/ /usr/share/nginx/html/
COPY portal/ /usr/share/nginx/html/
COPY deploy/maintenance.html /usr/share/nginx/html/maintenance.html
COPY --from=live-build /app/dist /usr/share/nginx/html/live
# The portal's own signature (it does not go through vite, docs/design/v3/K-app-shell.md 2.3): build.json to compare with, and portal-build.js for the page that is open.
# Same form as the game's: <version>+<commit>, or the build time in base 36 when no commit is given
ARG BUILD_COMMIT
COPY package.json /tmp/package.json
RUN V=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' /tmp/package.json | head -n 1) \
 && C="${BUILD_COMMIT:-}" \
 && if [ -z "$C" ]; then n=$(date +%s); C=""; while [ "$n" -gt 0 ]; do C="$(echo 0123456789abcdefghijklmnopqrstuvwxyz | cut -c $((n % 36 + 1)))$C"; n=$((n / 36)); done; C="t$C"; fi \
 && printf '{"build":"%s","version":"%s"}\n' "$V+$C" "$V" > /usr/share/nginx/html/build.json \
 && printf 'self.PORTAL_BUILD = "%s";\n' "$V+$C" > /usr/share/nginx/html/portal-build.js \
 && rm /tmp/package.json

FROM node:22-alpine AS server
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV DATA_DIR=/data
CMD ["npx", "tsx", "server/index.ts"]
