# =============================================================================
# Frontend — multi-stage Next.js build
# =============================================================================

# -- Stage 1: install dependencies --------------------------------------------
FROM node:20-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json* yarn.lock* pnpm-lock.yaml* ./
RUN \
    if [ -f pnpm-lock.yaml ]; then \
        corepack enable pnpm && pnpm install --frozen-lockfile; \
    elif [ -f yarn.lock ]; then \
        yarn install --frozen-lockfile; \
    elif [ -f package-lock.json ]; then \
        npm install; \
    else \
        npm install; \
    fi

# -- Stage 2: build the application ------------------------------------------
FROM node:20-alpine AS builder

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1

# Next.js inlines every NEXT_PUBLIC_* value into the browser bundle AT BUILD
# TIME. Setting them only under `environment:` in docker-compose.yml (runtime)
# left the bundle with empty strings: getWsUrl() returned null and the Keycloak
# client fell back to localhost defaults, while the compose file claimed
# otherwise. They must arrive here, as build args, to have any effect.
# NEXT_PUBLIC_API_URL is deliberately absent: an empty API base keeps the
# browser on the same-origin Next.js routes, which proxy to FastAPI through the
# server-side BACKEND_URL. See the frontend service in docker-compose.yml.
ARG NEXT_PUBLIC_WS_URL=""
ARG NEXT_PUBLIC_BACKEND_URL=""
ARG NEXT_PUBLIC_KEYCLOAK_URL=""
ARG NEXT_PUBLIC_KEYCLOAK_REALM=""
ARG NEXT_PUBLIC_KEYCLOAK_CLIENT_ID=""
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL \
    NEXT_PUBLIC_BACKEND_URL=$NEXT_PUBLIC_BACKEND_URL \
    NEXT_PUBLIC_KEYCLOAK_URL=$NEXT_PUBLIC_KEYCLOAK_URL \
    NEXT_PUBLIC_KEYCLOAK_REALM=$NEXT_PUBLIC_KEYCLOAK_REALM \
    NEXT_PUBLIC_KEYCLOAK_CLIENT_ID=$NEXT_PUBLIC_KEYCLOAK_CLIENT_ID

RUN \
    if [ -f pnpm-lock.yaml ]; then \
        corepack enable pnpm && pnpm run build; \
    elif [ -f yarn.lock ]; then \
        yarn build; \
    else \
        npm run build; \
    fi

# -- Stage 3: production runner -----------------------------------------------
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nextjs && \
    adduser --system --uid 1001 nextjs

# Copy standalone output and static assets
COPY --from=builder --chown=nextjs:nextjs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nextjs /app/.next/static ./.next/static
COPY --from=builder /app/public ./public/

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
