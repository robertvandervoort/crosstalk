FROM node:24-bookworm-slim AS base
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Prisma's query engine depends on OpenSSL. The slim images don't include the
# `openssl` CLI by default, which can cause noisy warnings and (in some setups)
# runtime incompatibilities. Install OpenSSL and CA certificates for reliability.
RUN apt-get update -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*


FROM base AS deps

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci


FROM base AS builder

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npx prisma generate
RUN npm run build


FROM base AS runner

ENV NODE_ENV=production
ENV PORT=54321
ENV HOSTNAME=0.0.0.0

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next
# Standalone server expects static assets at .next/standalone/.next/static
COPY --from=builder /app/.next/static ./.next/standalone/.next/static
COPY --from=builder /app/prisma ./prisma

EXPOSE 54321

CMD ["sh", "-c", "npx prisma migrate deploy && node .next/standalone/server.js"]


