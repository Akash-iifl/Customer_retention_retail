# syntax=docker/dockerfile:1
# Backend only - the React dashboard is built and served separately by
# retention-dashboard/Dockerfile (nginx), which reverse-proxies /api, /auth
# and /health here.
#
# Two stages: compilers and -dev headers are only needed to build wheels
# (xmlsec, pyodbc), so they stay in the builder and the runtime image ships
# just the shared libraries those wheels link against.

# ── Shared base: corporate CA + Microsoft ODBC repo ──────────────────────────
FROM python:3.10-slim AS base

# Trust a corporate root CA for this build only - never baked into the image.
# Needed behind the Zscaler TLS-inspecting proxy, which re-signs every HTTPS
# connection apt/curl/pip make. A no-op when no secret is supplied, so the same
# Dockerfile builds on GitHub-hosted runners and local dev.
# apt's own TLS check still rejects the re-signed cert for packages.microsoft.com;
# its Release file is GPG-verified against the Microsoft key below regardless of
# transport, so only that host's redundant TLS check is relaxed.
# One RUN, so the CA is still mounted after apt reinstalls ca-certificates
# (which regenerates the trust bundle and would otherwise drop it).
# `apt-get upgrade` pulls Debian security fixes newer than the base image -
# the Trivy scan fails on fixable HIGH/CRITICAL findings (e.g. apt, zlib1g).
RUN --mount=type=secret,id=corp_ca,target=/usr/local/share/ca-certificates/corp-ca.crt \
    set -e; \
    if [ -s /usr/local/share/ca-certificates/corp-ca.crt ]; then \
        update-ca-certificates; \
        echo 'Acquire::https::CAInfo "/etc/ssl/certs/ca-certificates.crt";' > /etc/apt/apt.conf.d/99corp-ca; \
        echo 'Acquire::https::packages.microsoft.com::Verify-Peer "false";' >> /etc/apt/apt.conf.d/99corp-ca; \
    fi; \
    apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends curl gnupg2 ca-certificates \
    && update-ca-certificates \
    && curl -fsSL https://packages.microsoft.com/keys/microsoft.asc \
        | gpg --dearmor -o /usr/share/keyrings/microsoft-prod.gpg \
    && curl -fsSL https://packages.microsoft.com/config/debian/12/prod.list \
        -o /etc/apt/sources.list.d/mssql-release.list \
    && apt-get update \
    && ACCEPT_EULA=Y apt-get install -y --no-install-recommends \
        msodbcsql18 unixodbc libxml2 libxmlsec1 libxmlsec1-openssl \
    && apt-get purge -y gnupg2 && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*

# Pin the system Python's setuptools to a release with the CVE-2025-47273 fix
# (>= 78.1.1). Same version is pinned in the app venv below.
ENV SETUPTOOLS_VERSION=78.1.1
RUN --mount=type=secret,id=corp_ca,target=/tmp/corp-ca.crt \
    if [ -s /tmp/corp-ca.crt ]; then export PIP_CERT=/etc/ssl/certs/ca-certificates.crt; fi; \
    pip install --no-cache-dir "setuptools==${SETUPTOOLS_VERSION}"

# ── Builder: compile wheels ──────────────────────────────────────────────────
FROM base AS builder
RUN apt-get update && apt-get install -y --no-install-recommends \
        gcc g++ unixodbc-dev libxml2-dev libxmlsec1-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
# PIP_CERT: pip uses its own certifi bundle, not the system one the corporate
# CA was added to in the base stage.
RUN --mount=type=secret,id=corp_ca,target=/tmp/corp-ca.crt \
    if [ -s /tmp/corp-ca.crt ]; then export PIP_CERT=/etc/ssl/certs/ca-certificates.crt; fi; \
    python -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip "setuptools==${SETUPTOOLS_VERSION}" wheel \
    && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM base AS app
WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Every setuptools copy in the image must be the pinned version. The build
# fails, printing the path, if any other version is found in any form
# (installed package, wheel or egg). Also prints - without failing - any
# requirements/lock file shipped inside a package that names setuptools 70.x,
# since Trivy reads those too.
# The spare setuptools wheel CPython keeps in ensurepip/_bundled is removed
# here, not in the base stage: `python -m venv` in the builder needs it, but
# nothing in the running app does.
RUN rm -f /usr/local/lib/python3*/ensurepip/_bundled/setuptools-*.whl; \
    wrong="$(find / -xdev -name 'setuptools-[0-9]*' ! -name "setuptools-${SETUPTOOLS_VERSION}*" 2>/dev/null)"; \
    if [ -n "$wrong" ]; then echo "setuptools other than ${SETUPTOOLS_VERSION} present:"; echo "$wrong"; exit 1; fi; \
    echo "setuptools copies:"; find / -xdev -name 'setuptools-[0-9]*' 2>/dev/null; \
    echo "files mentioning setuptools 70.x:"; \
    grep -rIlE 'setuptools[ =<>~!]*70\.' /opt/venv /usr/local/lib 2>/dev/null || echo "  none"

# Application source only. config.toml, .env, certs/ and Data_files/ are
# mounted at run time (see docker-compose.yml), never baked into the image.
# Any new root-level module that core/, services/ or routes/ imports must be
# added here and to .dockerignore, or the container fails at import time.
COPY ["main.py", "auth.py", "middleware.py", "SQL_connect_customer_retention (1).py", "./"]
COPY core ./core
COPY services ./services
COPY routes ./routes
COPY tasks ./tasks

# Non-root. logs/, generated/ and manual_data/ are written at runtime and persisted via
# named volumes or host mounts in docker-compose.yml.
RUN useradd --system --uid 10001 --home /app app \
    && mkdir -p logs generated manual_data \
    && chown -R app:app logs generated manual_data
USER app

ENV PORT=3035 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
EXPOSE 3035

# Reached only by the frontend nginx over the compose network, so this runs
# plain HTTP (SERVE_HTTPS=false in docker-compose.yml); still honours
# SERVE_HTTPS if the image is ever run standalone with its own certs.
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=5 \
    CMD sh -c '\
        if [ "$SERVE_HTTPS" = "false" ]; then \
            curl -fs http://localhost:${PORT}/health; \
        else \
            curl -fsk https://localhost:${PORT}/health; \
        fi'

CMD ["python", "main.py"]
