# syntax=docker/dockerfile:1
FROM node:24-slim AS build
WORKDIR /frontend
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=build /frontend/build /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8000

# Probes the internal plain-HTTP :8080/healthz block in nginx.conf, not the
# public TLS :8000 - sidesteps BusyBox wget's inconsistent TLS support.
# 127.0.0.1 explicitly, not "localhost" - nginx only binds the IPv4 loopback
# (listen 127.0.0.1:8080), and "localhost" can resolve to ::1 first in the
# container's /etc/hosts, which would be an instant connection-refused.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
