# Running in Docker

## Start

```sh
cp .env.example .env        # then edit it
mkdir -p data               # must exist and be yours, or Docker creates it as root
docker compose up -d --build
docker compose ps           # "healthy" after about 30 seconds
```

Open one of the origins in `APP_ORIGINS`, by default <http://localhost:8420>.

## Settings (`.env`)

| Name                               | Meaning                                                        |
| ---------------------------------- | -------------------------------------------------------------- |
| `INSTANCE_NAME`                    | Shown in the app and to agents.                                |
| `AUTH_MODE`                        | `trusted` or `access` (the default when unset).                |
| `OWNER_NAME`                       | The author of every change in `trusted` mode.                  |
| `APP_ORIGINS`                      | Required. The exact origins you use, comma-separated.          |
| `KB_BIND`, `KB_PORT`               | Host address and port, default `127.0.0.1:8420`.               |
| `KB_DATA_DIR`                      | Data directory on the host, default `./data`. Create it first. |
| `KB_UID`, `KB_GID`                 | User the container runs as. Use `id -u` and `id -g`.           |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | For `access` mode, see [DEPLOY.md](DEPLOY.md).                 |

Apply changes with `docker compose up -d`.

## Network and access

In `trusted` mode **anyone who can reach the port can read and change everything**. That includes other users and processes on this machine and other containers on the same Docker network.

The port is published on `127.0.0.1` only. If you set `KB_BIND` to another address, note that Docker-published ports **bypass host firewalls** such as ufw.

## Adding an origin

An origin is scheme, host and port as typed in the browser or MCP URL, without a path: `http://localhost:8420`, `https://kb.<your-domain>`. Add it to `APP_ORIGINS` and run `docker compose up -d`.

- A `403 bad_host` or `bad_origin` answer means the origin is missing; the message names what arrived.
- A reverse proxy or tunnel in front must pass the original `Host` header through, and should pass WebSocket upgrades on `/api/live`; without them changes arrive within a minute and nobody else shows.
- `/api/health` is not checked.

## Connecting agents

Use an origin from `APP_ORIGINS` plus `/mcp`.

Claude Code:

```sh
claude mcp add --transport http --scope user knowledge-base http://localhost:8420/mcp
```

OpenCode:

```sh
opencode mcp add knowledge-base --global --url http://localhost:8420/mcp
```

or in `opencode.json`:

```jsonc
{
	"mcp": {
		"servers": {
			"knowledge-base": {
				"type": "remote",
				"url": "http://localhost:8420/mcp",
			},
		},
	},
}
```

## Update

```sh
docker compose exec app node docker/backup.mjs
git pull
docker compose up -d --build
```

Database migrations run at start, before the server listens.

## Backups

The server writes `<data>/backups/daily-<time>.sqlite` when the last one is a day old, and keeps the newest 14. On demand (never pruned):

```sh
docker compose exec app node docker/backup.mjs
```

Backups are consistent snapshots (`VACUUM INTO`). Don't copy the live database files under `<data>/d1` instead. The backups live next to the data, so copy them to another machine too.

## Restore

```sh
ls data/backups
docker compose stop app
docker compose run --rm --no-deps app node docker/restore.mjs <file name>
docker compose up -d
```

The restore checks the file, first saves the current data as `pre-restore-<time>.sqlite`, and refuses while the server runs. After a crash it can refuse for up to 10 seconds.

## Logs

```sh
docker compose logs -f app
```

## Why Miniflare

The container runs the production Worker bundle in workerd, the runtime Cloudflare uses, started by [docker/server.mjs](../docker/server.mjs) through Miniflare. `wrangler dev` was rejected: it is a development server with file watching, a rebuild step, an inspector and local data-browsing endpoints. Miniflare starts only what the script asks for. It is still a development library, so its version is pinned in `docker/package.json`; keep it equal to the one Wrangler uses (`npm ls miniflare`).
