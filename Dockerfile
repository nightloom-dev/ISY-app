FROM node:22-slim

# The Prisma 7 query client is Rust-free, but the CLI's schema engine (used by
# `migrate deploy` on startup) is still a native binary linked against libssl.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Workspace manifests first, so `npm ci` is cached until deps change.
COPY package.json package-lock.json tsconfig.base.json ./
COPY backend/server/package.json backend/server/
# isy/parser, isy/stage0 and the rest come from @nightloom/isy on npm, so npm ci
# is the whole of it — there is no client left in this repository to build.
RUN npm ci

COPY backend/server backend/server
# prisma.config.ts resolves DATABASE_URL eagerly, but `generate` never connects —
# any syntactically valid URL works here. The real one comes from the PaaS at runtime.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    npm run db:generate -w isy-server \
    && npm run build -w isy-server

# ponytail: single stage keeps devDependencies in the image (prisma CLI is needed
# for `migrate deploy` at startup). Split into a builder stage if image size matters.
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "isy-server"]
