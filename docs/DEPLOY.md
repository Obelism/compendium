# Deploying to Cloudflare

Each instance is its own Worker and D1 database, described by one block in `instances.jsonc`. Git ignores that file, so keep a copy. Copy `instances.example.jsonc` to it, name the block after the instance (below: `<name>`), and set `name`, the route and the vars.

`npm run instance -- <name> <command>` runs a Wrangler command for that instance: it adds the block to `wrangler.jsonc` as an `env`, and refuses a name it doesn't know.

## 1. Database

```sh
npx wrangler d1 create compendium-<name>
```

Put the printed `database_id` in the block's `d1_databases`, then:

```sh
npm run instance -- <name> d1 migrations apply DB --remote
```

## 2. Access

1. Zero Trust → Access → Applications → add a **self-hosted** application for the instance's hostname (the whole host, including `/mcp`).
2. Add an Allow policy for the people who may use it.
3. In the application's **Advanced settings**, turn on **Managed OAuth**, so MCP clients can sign in. Allow the redirect URIs of your clients (localhost and loopback for CLI clients).
4. Set `ACCESS_TEAM_DOMAIN` (`https://<team>.cloudflareaccess.com`) and `ACCESS_AUD` (the application's AUD tag). Neither is a secret.

Set `APP_ORIGINS` to `https://<hostname>`, keep `AUTH_MODE` at `access` and `DEV_USER_EMAIL` empty. **Never deploy with `AUTH_MODE=trusted`**: the instance would be public.

## 3. Deploy

```sh
npm run instance -- <name> d1 migrations apply DB --remote
npm run instance -- <name> deploy
```

`workers_dev` and `preview_urls` stay off, so the Worker is reachable only on its route. Check `https://<hostname>/api/health`; every other URL must ask you to sign in.

## Deploy on every push to main

Cloudflare's Workers Builds can do step 3 whenever `main` changes. In the Worker's **Settings → Build**, connect the repository and set:

| Setting                    | Value                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| Git branch                 | `main`                                                                                            |
| Build command              | `npm run check`                                                                                   |
| Deploy command             | `npm run instance -- <name> d1 migrations apply DB --remote && npm run instance -- <name> deploy` |
| Build variable `INSTANCES` | The contents of `instances.jsonc`                                                                 |
| Builds for other branches  | off                                                                                               |

The API token Cloudflare creates for this can't change the database. Add **Account → D1 → Edit** to it under **My Profile → API Tokens**, or the migrations fail.

Installed web apps take the new version up on their own, see [Installed and offline](../README.md#installed-and-offline). That section also says how to recover from a broken release: `wrangler rollback` counts as a new version to them.

A failing check or migration stops the deploy, and the running version stays. Migrations run before the new code is live, so each one must also work with the code before it.

The Durable Object behind [Who is here](../README.md#who-is-here) needs no setup: `wrangler deploy` creates it, from `migrations` in `wrangler.jsonc`. Each instance's block needs its `durable_objects` binding. `wrangler rollback` can't go back to a version from before it, and a deploy that no longer exports a class that still has objects is refused. So to undo a release, revert it but keep the `Live` export in `src/index.ts`, its class, binding and `migrations` entry. To remove the class for good, take out the binding and export and add a migration with `"deleted_classes": ["Live"]`, which deletes what it stored.

## Backup

Two things, for different problems: Time Travel rolls the database back after a mistake, a backup is a copy outside Cloudflare.

### Time Travel

Restores the database to any minute in the retention window:

```sh
npm run instance -- <name> d1 time-travel info DB
npm run instance -- <name> d1 time-travel restore DB --timestamp=<RFC 3339 time>
```

### Back up

```sh
npm run backup -- --env <name> [--out <dir>] [--keep <n>]
```

Exports the deployed database, loads the export to check it, and writes `<name>-<UTC time>.sql.gz`. The database can't serve requests while the export runs. A file with that name is always complete and checked; on any failure the command exits 1 and writes none. That includes text with a NUL character, which D1's export would cut off.

- The default directory is `${XDG_DATA_HOME:-~/.local/share}/knowledge-base/backups`. A directory given with `--out` needs an existing parent, and can't be in the repository.
- `--keep <n>` then removes this instance's oldest backups, leaving `n`. Without it nothing is removed.
- A backup holds everything in the knowledge base, unencrypted. It is created readable by you only, but file systems without Unix permissions, such as NTFS, ignore that.

### Restore

A backup only goes into an empty database, so restoring never overwrites one. To replace a live database:

1. Check the file: `npm run restore -- <file> --dry-run`.
2. If migrations were added since the backup, check out the code it was made with. The restore refuses when the applied migrations differ, and names them.
3. Create a database: `npx wrangler d1 create compendium-<name>-restored`.
4. Put its `database_name` and `database_id` in the instance's block. The deployed Worker keeps using the old database until you deploy.
5. `npm run instance -- <name> d1 migrations apply DB --remote`
6. `npm run restore -- <file> --env <name>`
7. Return to the current code, apply its migrations (step 5) and `npm run instance -- <name> deploy`.

The old database stays as it was. Anything written after the backup is only there.

The restore reads everything back and compares it with the file, and exits 1 on any difference. The database is unavailable while the import runs. Wrangler says a failed import leaves the database as it was (Cloudflare's documentation doesn't say); if the comparison fails, the data is in: start over with a new database.

`--database <database name>` instead of `--env` targets a migrated database that isn't in `instances.jsonc`; with several Cloudflare accounts, set `CLOUDFLARE_ACCOUNT_ID`. Add `--local` to restore into local D1 (`.wrangler/state`, or `--persist-to <dir>`).

Don't import a `wrangler d1 export` by hand: D1 can't import a dump of a database with a full-text search table. The restore converts it.

### Daily backup with systemd

Replace the paths and `<name>`. `ExecStart` needs the full path of a Node 24 binary that stays put, not a version manager's per-shell one.

`~/.config/systemd/user/knowledge-base-backup.service`:

```ini
[Unit]
Description=Knowledge base backup
RequiresMountsFor=/path/to/drive

[Service]
Type=oneshot
WorkingDirectory=/path/to/knowledge-base
EnvironmentFile=-%h/.config/knowledge-base/backup.env
ExecStart=/path/to/node scripts/backup.mjs --env <name> --out /path/to/drive/folder/knowledge-base --keep 30
```

`~/.config/systemd/user/knowledge-base-backup.timer`:

```ini
[Unit]
Description=Daily knowledge base backup

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```

```sh
loginctl enable-linger
systemctl --user daemon-reload
systemctl --user enable --now knowledge-base-backup.timer
systemctl --user start knowledge-base-backup.service
journalctl --user -u knowledge-base-backup.service
```

- Without lingering the timer only runs while you are logged in. `Persistent=true` catches up on a run missed while the machine was off.
- Wrangler uses your `wrangler login`, or `CLOUDFLARE_API_TOKEN` (D1 edit permission) from `backup.env` (mode 600).
- Drop `RequiresMountsFor=` for a directory on the system drive. An unmounted drive's mount point usually still exists, so keep `--out` at least two levels below it.
