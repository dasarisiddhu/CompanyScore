# =============================================================================
# infra/railway/Dockerfile
#
# Multi-stage build — one image runs BOTH the Next.js web app AND the
# BullMQ agent worker. Railway runs two separate services from the same
# image using different start commands:
#
#   Service "web"   → CMD ["node", "apps/web/.next/standalone/server.js"]
#   Service "agent" -> CMD ["node", "apps/agent/dist/queue/bullmq.js"]
#
# Stages:
#   1. base        — Node 20 Alpine + pnpm
#   2. deps        — install all workspace deps
#   3. builder     — compile shared-types + agent + web
#   4. python      — install Python NLP deps
#   5. runner      — lean production image
# =============================================================================

# ── 1. Base ───────────────────────────────────────────────────────────────────
FROM node:20-alpine AS base

RUN apk add --no-cache \
    libc6-compat \
    python3 \
    py3-pip \
    gcc \
    musl-dev \
    python3-dev

WORKDIR /app

# ── 2. Install dependencies ───────────────────────────────────────────────────
FROM base AS deps

# Copy manifests only (layer-cache friendly)
COPY package.json pnpm-workspace.yaml ./
COPY apps/web/package.json   ./apps/web/
COPY apps/agent/package.json ./apps/agent/
COPY packages/shared-types/package.json ./packages/shared-types/
COPY packages/config/package.json       ./packages/config/

# Install all workspace deps
RUN npm install

# ── 3. Builder ────────────────────────────────────────────────────────────────
FROM deps AS builder

# Copy full source
COPY . .

# Build shared-types first (other packages depend on it)
RUN npm run build --workspace=@companyscore/shared-types

# Build agent (TypeScript → dist/)
RUN npm run build --workspace=@companyscore/agent

# Build Next.js with standalone output
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace=@companyscore/web

# ── 4. Python NLP deps ────────────────────────────────────────────────────────
FROM base AS python-deps

RUN pip3 install --break-system-packages --no-cache-dir \
    vaderSentiment==3.3.2 \
    textblob==0.18.0 \
    spacy==3.7.6

# Download spaCy model
RUN python3 -m spacy download en_core_web_sm

# ── 5. Runner — lean production image ─────────────────────────────────────────
FROM node:20-alpine AS runner

RUN apk add --no-cache \
    python3 \
    py3-pip \
    libc6-compat \
    # Playwright system deps (Chromium)
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont

WORKDIR /app

# Non-root user for security
RUN addgroup --system --gid 1001 nodejs && \
    adduser  --system --uid 1001 nextjs

# ── Copy Python packages from python-deps stage ───────────────────────────────
COPY --from=python-deps /usr/lib/python3*/site-packages /usr/lib/python3/site-packages
COPY --from=python-deps /usr/local/lib/python3*/dist-packages /usr/local/lib/python3/dist-packages 2>/dev/null || true

# Copy spaCy model
COPY --from=python-deps /root/.local /root/.local 2>/dev/null || true
COPY --from=python-deps /usr/local/lib/python3.12 /usr/local/lib/python3.12 2>/dev/null || true

# ── Copy Next.js standalone build ─────────────────────────────────────────────
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static      ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public            ./apps/web/public

# ── Copy agent dist ───────────────────────────────────────────────────────────
COPY --from=builder --chown=nextjs:nodejs /app/apps/agent/dist ./apps/agent/dist

# ── Copy NLP Python script ────────────────────────────────────────────────────
COPY --from=builder --chown=nextjs:nodejs /app/apps/agent/nlp ./apps/agent/nlp

# ── Copy shared-types compiled output ────────────────────────────────────────
COPY --from=builder --chown=nextjs:nodejs /app/packages/shared-types/dist ./packages/shared-types/dist

# ── Playwright: use system Chromium instead of bundled ───────────────────────
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser

# ── Next.js env ───────────────────────────────────────────────────────────────
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

USER nextjs

EXPOSE 3000

# ── Default CMD — web server (Railway overrides per service) ──────────────────
CMD ["node", "apps/web/server.js"]

# ── Agent worker CMD (set in Railway service config) ─────────────────────────
# CMD ["node", "apps/agent/dist/queue/bullmq.js"]
