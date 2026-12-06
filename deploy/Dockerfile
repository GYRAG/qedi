# The hosted demo's backend (deploy/server.mts): simulator, bank, shops, agent and the public gateway.
# Build from the repository root: docker build -f deploy/Dockerfile .
FROM node:22-bookworm-slim
# better-sqlite3 falls back to compiling when no prebuilt binary matches.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund
ENV NODE_ENV=production TBC_MODE=mock QEDI_PERSIST_DIR=/data PORT=8080
EXPOSE 8080
CMD ["node_modules/.bin/tsx", "deploy/server.mts"]
