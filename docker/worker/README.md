# Headless Always-On Pharos Worker (Docker)

Run a 24/7 outbound Linux Worker on any VPS or homelab so Fleet routines, scheduled tasks, and `/api/intake` webhooks keep running even when your laptop is closed. It shares the same Cloudflare Relay and Durable Object task lease queue as your MacBook.

## Quick start

```bash
export AGENTS_URL="https://pharos.example.com"
export AGENTS_KEY="your-relay-key"
export PHAROS_WORKSPACE_DIR="/srv/repos"

docker compose -f docker/worker/docker-compose.yml up -d --build
docker compose -f docker/worker/docker-compose.yml logs -f
```

## Notes

- **Outbound only**: No inbound ports, VPN, or public IP required.
- **Worktrees & transcripts persist**: `~/.config/agents` and `~/.claude` are stored in named Docker volumes.
- **Seed Fleet (optional)**: `docker compose -f docker/worker/docker-compose.yml exec pharos-worker pharos fleet-init`.
- **Pair without sharing the owner key**: Mount or generate a paired device config via `pharos login`, or pass a sub-account key (`phk_…`) as `AGENTS_KEY`.
