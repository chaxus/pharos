# Always-on headless Pharos Worker (Linux, Node 24)
# Runs a non-interactive outbound CLI daemon on any VPS / homelab so Fleet tasks
# and external /api/intake dispatches keep running even when your laptop is asleep.
FROM node:24-slim AS build

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable

WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol packages/protocol
COPY packages/fleet packages/fleet
COPY apps/cli apps/cli
COPY templates templates

RUN pnpm install --frozen-lockfile --filter @alixex/agents-cli... \
  && pnpm --filter @alixex/agents-protocol build \
  && pnpm --filter @alixex/agents-fleet build \
  && pnpm --filter @alixex/agents-cli build

FROM node:24-slim

RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /workspace /home/node/.config/agents /home/node/.claude \
  && chown -R node:node /workspace /home/node

WORKDIR /app
COPY --from=build --chown=node:node /src/node_modules /app/node_modules
COPY --from=build --chown=node:node /src/packages/protocol /app/packages/protocol
COPY --from=build --chown=node:node /src/packages/fleet /app/packages/fleet
COPY --from=build --chown=node:node /src/apps/cli /app/apps/cli
COPY --from=build --chown=node:node /src/templates /app/templates

# Install global symlink so `pharos` is directly on PATH.
RUN ln -sf /app/apps/cli/bin/agents.js /usr/local/bin/pharos && chmod +x /app/apps/cli/bin/agents.js

USER node
ENV HOME=/home/node
ENV NODE_ENV=production
WORKDIR /workspace

HEALTHCHECK --interval=60s --timeout=10s --start-period=15s --retries=3 \
  CMD pharos status --json >/dev/null 2>&1 || exit 1

ENTRYPOINT ["pharos"]
CMD ["run"]
