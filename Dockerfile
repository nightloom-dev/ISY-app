FROM node:22-slim

# openssl: required by Prisma engines on debian-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Workspace manifests first, so `npm ci` is cached until deps change.
COPY package.json package-lock.json tsconfig.base.json ./
COPY backend/client/package.json backend/client/
COPY backend/server/package.json backend/server/
RUN npm ci

COPY backend/server backend/server
RUN npm run db:generate -w isy-server && npm run build -w isy-server

# ponytail: single stage keeps devDependencies in the image (prisma CLI is needed
# for `migrate deploy` at startup). Split into a builder stage if image size matters.
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "isy-server"]
