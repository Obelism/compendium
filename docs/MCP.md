# MCP

Streamable HTTP at `/mcp`, on the same host as the web app.

## Connecting

```sh
claude mcp add --transport http --scope user knowledge-base https://<host>/mcp
```

- On Cloudflare, run `/mcp` in Claude Code to sign in through Access (Managed OAuth, see [DEPLOY.md](DEPLOY.md)).
- In a `trusted` instance there is no sign-in; the URL's origin must be in `APP_ORIGINS` (see [DOCKER.md](DOCKER.md)).

Requests without an `Origin` header are accepted; a foreign one is refused.

## Tools

| Tool                   | Does                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `get_guide`            | How to use the knowledge base, by `topic`; see [Guides](#guides).                                            |
| `get_project_overview` | Description, folders, collections with fields, recent documents. Call first.                                 |
| `list_projects`        | All projects.                                                                                                |
| `create_project`       | With starter folders and collections unless `template: false`.                                               |
| `update_project`       | Name, description, status.                                                                                   |
| `create_folder`        | By path, creating missing parents.                                                                           |
| `update_folder`        | Rename, move, description, position.                                                                         |
| `delete_folder`        | Empty folders only.                                                                                          |
| `create_collection`    | With typed fields.                                                                                           |
| `update_collection`    | Name, folder, description, the whole field list. `fields` needs `base_version`; `force` hides values in use. |
| `delete_collection`    | Empty collections only.                                                                                      |
| `query_collection`     | Filters `eq neq contains in before after is_empty`, sort, `limit`, `cursor`, `include_body`.                 |
| `search`               | Ranked snippets. By project, folder, collection, tags; `include_related`, `include_shared`.                  |
| `list_documents`       | By project, folder or collection; `archived`.                                                                |
| `get_document`         | Body, properties, location, version.                                                                         |
| `create_document`      | In a folder or a collection.                                                                                 |
| `update_document`      | Needs `base_version`. Full `body` or exact `edits`; `title`, `tags`, partial `properties`.                   |
| `move_document`        | To a folder or collection, also in another project.                                                          |
| `archive_document`     | Reversible.                                                                                                  |
| `restore_document`     |                                                                                                              |
| `list_revisions`       | Version history.                                                                                             |
| `get_revision`         | One earlier version.                                                                                         |

Every document a tool returns carries its web address as `url`. It uses the `APP_ORIGINS` entry the request came in on, otherwise the first one, so list the public origin first. Without `APP_ORIGINS` it uses the request's own origin.

Folders are addressed by path (`Architecture/Data`) or id, collections by name, `Folder/Name` or id. Properties use field names.

## Sub-projects

A project can have a `parent`, one level deep; `shared` is neither. `create_project` takes `parent`, `update_project` takes `parent` (`""` detaches), `list_projects` reports it, and `get_project_overview` adds `parent` or `sub_projects`. A `search` with a `project` also covers its parent or sub-projects unless `include_related` is `false`, or a folder or collection is given. Relations may point to the project, its parent, its sub-projects or `shared`; links made before a project moved are kept.

## Guides

Five Markdown guides in [src/guides](../src/guides) tell agents how to work here: `start`, `filing`, `writing`, `collections` and `project-setup`. The owner reads the same text at `/guides`.

- **Tool** `get_guide`: without `topic`, the `start` guide plus the list of the others.
- **Resources** `guide://<topic>`, as `text/markdown`.
- **Prompt** `connect-repository`, with an optional `project` slug: follow `project-setup` for the current repository and confirm before importing.

## Errors and limits

A failed call returns `isError` with JSON `{ "error": code, "message": … }`. Codes: `invalid_input`, `not_found`, `conflict` (with `current_version`), `name_taken`, `not_empty`, `in_use`, `cycle`, `too_deep`, `too_large`, `edit_no_match`, `edit_not_unique`, `forbidden`. Input that fails a tool's schema is rejected by the MCP layer with its own message.

Bodies are at most 500 KB; title, body, tags and properties together 1 MB; a collection's fields 500 KB; requests 2 MB. `include_body` returns at most 200 KB of bodies per query: rows left out have `body_cut: true`, read them with `get_document`.

Collections carry a `version`. A stale `base_version` answers `conflict` with `current_version`.

Select options may contain commas, not line breaks. `__proto__` is not a field name.

Lists are capped and say `truncated: true`; see [limits.ts](../src/service/limits.ts).
