# Obelism Compendium

**A knowledge base for your team and its agents.**

[Website](https://www.obelism.studio/open-source/compendium) ·
[Docs](https://www.obelism.studio/docs/compendium) ·
[Getting started](https://www.obelism.studio/docs/compendium/getting-started) ·
[Deploy to Cloudflare](https://www.obelism.studio/docs/compendium/cloudflare) ·
[Connect an agent](https://www.obelism.studio/docs/compendium/agents)

[![A drawer of pages for a demo shop. Noor and Sam are typing in the front page while Claude Code and Codex search and read.](.github/images/hero.webp)](https://www.obelism.studio/open-source/compendium)

Everyone works on the same pages, at the same time: people in a web app, AI agents over MCP. Agents look things up before they start, and write down what they find. You host it yourself.

![The Compendium app with a decision open. Two people's carets are in the text, and two agents are shown at the top.](.github/images/app.webp)

<table>
<tr>
<td width="50%" valign="top"><img src=".github/images/follow.webp" alt="A page while following Noor, with a button to stop."><br><b>Follow a teammate.</b> Click their avatar and go where they go, until you scroll or type.</td>
<td width="50%" valign="top"><img src=".github/images/edits.webp" alt="An agent's change arrives in a page that two people are editing."><br><b>Edits come together.</b> Changes in different places merge by themselves. Where they overlap, you pick.</td>
</tr>
</table>
<table>
<tr>
<td width="50%" valign="top"><img src=".github/images/tools.webp" alt="Three tool calls: search finds two pages before the work, get_document reads one during it, and create_document adds a decision after it."><br><b>Your agents get tools.</b> Built-in guides tell them where things go.</td>
<td width="50%" valign="top"><img src=".github/images/offline.webp" alt="A page being written without a connection, saved on the device."><br><b>Works offline.</b> Read, search and write without a connection. Edits are sent once you are back.</td>
</tr>
</table>

## Start

```sh
git clone https://github.com/Obelism/compendium
cd compendium
cp .env.example .env        # then edit it
mkdir -p data
docker compose up -d --build
```

Open <http://localhost:8420> and connect your agent:

```sh
claude mcp add --transport http --scope user compendium http://localhost:8420/mcp
```

[Docker](https://www.obelism.studio/docs/compendium/docker) has the settings and how to reach it from other devices. To use it with a team, [deploy it to Cloudflare](https://www.obelism.studio/docs/compendium/cloudflare) behind Access, with [backup and restore](https://www.obelism.studio/docs/compendium/backups). Everyone you let in can read and change everything.

## How it works

One Worker (Hono, D1, a Durable Object) serves the web app (React), the HTTP API (`/api`) and MCP (`/mcp`). One deployment serves one owner.

The tools are in [Tools](https://www.obelism.studio/docs/compendium/tools). How agents should use it: [src/guides](src/guides), also at `/guides` in the app.

## Local development

Needs Node 24 (`.nvmrc`).

```sh
npm ci
cp .dev.vars.example .dev.vars   # signs you in as a dev user on localhost
npm run db:migrate:local
npm run dev                      # http://localhost:8421
npm run seed                     # in a second terminal: demo data
```

**Don't expose `npm run dev`** (no `--ip 0.0.0.0`, tunnel or proxy): the dev user is signed in by the request's `Host` header, which anyone who can reach the server can forge.

`npm run dev` rebuilds the web app when files in `client/` change. The seed script goes through the HTTP API; to seed another instance that trusts its network, pass its origin: `npm run seed -- http://localhost:8420`.

```sh
npm run check
```

## Model

| Thing       | What it is                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Project     | Has a slug. The `shared` project holds knowledge for all projects and can't be archived.                                         |
| Sub-project | A project with a parent, one level deep. Searching it also covers the parent, and the other way round.                           |
| Folder      | Nested up to 8 levels, with a description of what belongs in it. Sibling names are unique.                                       |
| Collection  | A database: typed fields (text, number, checkbox, date, url, select, multi_select, relation).                                    |
| Document    | Title, Markdown body, tags. In a folder, or a row of a collection with a value per field.                                        |
| Revision    | One per saved version of a document, with author and source (`web` or `mcp`). Moving and archiving count. Autosaves are thinned. |

- Updates pass the version they are based on; a stale one is refused and nothing is written.
- The web API can make a create safe to repeat: with an `id` of your own (12 characters, `0-9a-z`), `POST /api/documents` answers 200 with the existing document, unchanged, if you made it before. A save can carry a `write_id` of your own (16 characters) and `after_write_id`, which refuses it as a conflict unless the write with that token is the latest.
- The web API's autosaves (`autosave: true` on `PATCH /api/documents/:id`) each make a new version but replace the same author's previous web revision while that one is less than 10 minutes old and less than 10 minutes newer than the one before it. A long writing session keeps about one revision per 10 minutes, and its last state stays when you return later; version numbers have gaps. The first version and `mcp` revisions stay.
- A client keeps a local copy through `GET /api/sync?known=<digest>` (every project, folder and collection, plus `[id, version, stamp]` of every document; refetch when version or stamp differs) and `POST /api/sync/documents` with up to 500 `ids` (as many rows as fit in 2 MB; ask again for those in `pending`).
- A write can name who made it (`X-Expected-User`, URI-encoded); it is refused with 401 `other_user` when someone else is signed in. The web app does, so text typed by one user is never saved as another.
- Documents are archived, never deleted. Folders and collections can be deleted only when empty.
- Removing a field or option that is in use, or changing a used field's type, is refused unless forced. Forced values stay stored but hidden.
- By default, new projects get Strategy, Research, Design, Architecture and Operations folders and Decisions and Resources collections ([template](src/service/template.ts)). Change this in the web app under Settings; existing projects stay as they are.
- Settings can also replace the name "Compendium" in the web app with your logo, with a second image for dark mode.

## Authentication

`AUTH_MODE` decides who may use an instance:

- `access` (default): every request needs a valid Cloudflare Access token. Without the Access settings, everything is refused.
- `trusted`: your network does the access control. Every request acts as `OWNER_NAME`, and only hosts and origins listed in `APP_ORIGINS` are accepted. Never use it on a publicly reachable deployment.

`/api/health` is the only open route.

The web app stores the whole knowledge base on each device that opens it, and shows that copy before it has asked who is signed in. Sign out on shared devices.

## Who is here

A page shows, top right, who else has it open: people, your own other windows, and agents, for 2 minutes after their last call on it. A tab hidden for 30 seconds no longer counts. People's carets and selections show in the text, in their colour; click someone's avatar to follow them, also to other pages, until you scroll, click, touch, type, press Escape or go elsewhere, or they have been gone for a few seconds. Agents have no caret and cannot be followed. Changes made elsewhere arrive at once. All of it comes over one WebSocket (`/api/live`) to a single Durable Object ([src/app/live.ts](src/app/live.ts)); without it the app syncs every minute and on return, and shows nobody.

## Installed and offline

The web app can be installed (Add to Home Screen) and opens without a connection: a service worker keeps one build of the app on the device, next to the copy of the knowledge base. Reading, search and writing work offline; moving, archiving and restoring pages, History, older versions, guides and changing the structure need a connection.

- **Updates** are looked for at start, on return to the app and hourly. A new version takes over as soon as all its files are stored, and the next start uses it. An open page keeps running its build until the next navigation with nothing unstored or being typed, or until Reload is used, so API changes must stay compatible with it.
- **A broken release** is fixed by deploying again, a fix or a revert. Opening the broken app once makes the browser fetch the fix; the open after that runs it. This needs nothing of the broken page.
- **A broken service worker** is replaced the same way. If it can't be, set `KILL` in [client/vite-pwa.ts](client/vite-pwa.ts) to `true` and push: the worker then removes itself and what it stored from each device that opens the app, which reads from the network again.
- **Writing** is stored on the device as it is typed, in a database of its own ([client/src/document/drafts.ts](client/src/document/drafts.ts)), and sent once possible, also after a reload, a crash or a new sign-in. A record goes once the server has it. One user’s records are never shown to or sent as another: they wait until that user signs in again. It needs Web Locks, so over plain http from another machine nothing is kept and closing the tab warns instead. Changing its shape needs a migration: records of another version are left alone. Signing out warns about pages not sent yet and deletes them.
- **Behind Access**, the app opens from the device before anyone has signed in, then says that you're signed out. Sign out removes the app and the copy from the device, then goes to Access' logout: only that ends the single sign-on session as well as the app's. Installed on an iPhone, Access opens over the app: close it, and the app shows that you're signed out, or carries on if you still are signed in. The icons are inlined in the manifest and the page, as phones fetch them without cookies.

`npm run dev` serves the same worker: after a change, reload twice.

## Not included

File attachments, letter-by-letter co-editing (carets are live, text follows about a second later), boards, calendars, formulas, permissions, semantic search.

## License

[MIT](LICENSE). The fonts in `client/src/fonts` have their own licenses, next to them.
