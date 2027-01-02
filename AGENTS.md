# Working on this repo

- All rules live in `src/service/`; `src/app/api.ts` (HTTP) and `src/app/mcp.ts` (MCP) only translate. Input schemas are in `src/service/schemas.ts`.
- Every document write goes through `write()` in `documents.ts`: new version, revision and search row in one batch. Don't update `documents` elsewhere.
- One deployment per owner: nothing owner-specific in the repository. Each instance is a block in `instances.jsonc`, which git ignores and which never contains secrets.
- The guides in `src/guides/` tell agents how the tools behave: a behaviour change to a tool updates its guide.
- The docs for people who run it are at https://www.obelism.studio/docs/compendium, written in Obelism Content, not here. A change to setup, settings, tools or limits needs a change there: say so in the pull request.
- Markdown is untrusted input. No raw HTML, keep the CSP strict.
- Schema changes are new files in `migrations/`, never edits. A new table also goes in `scripts/lib/backup.mjs`; backup and restore refuse tables they don't know.
- `docker/` runs under plain Node (no TypeScript). Its `miniflare` version matches the root one, and `compatibilityDate` in `docker/server.mjs` matches `wrangler.jsonc`.
- A deploy leaves web apps running the previous version, possibly for days: keep API changes compatible with it.
- `client/src/pwa/sw.js` decides what a device runs. It must never store a sign-in page, and a fixed build must be able to replace a broken one.
- Check: `npm run check`.
- No `npm run dev` is assumed to be running; start and stop your own.
- `npm run dev` has a sign-in bypass keyed on the `Host` header: never bind it beyond localhost or tunnel to it.
