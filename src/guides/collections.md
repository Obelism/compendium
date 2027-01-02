# Collections

A collection is a table whose rows are documents. Each row has a title, typed fields and a Markdown body.

## Finding rows

`query_collection` filters on field values; `search` looks for words. All filters must match.

| Operator          | Use                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `eq`, `neq`, `in` | Exact value, ignoring case. `in` takes a list. For lists, `eq` and `in` match any item; `neq` matches when no item is equal. |
| `contains`        | Part of a text. For multi_select, relation and tags: has this item.                                                          |
| `before`, `after` | Dates and numbers, not including the value itself.                                                                           |
| `is_empty`        | No value. Pass `false` for rows that have one.                                                                               |

You can also filter and sort on `title`, `tags`, `created_at` and `updated_at`.

```json
{
	"project": "my-project",
	"collection": "Decisions",
	"filters": [{ "field": "Date", "op": "after", "value": "2026-06-30" }],
	"sort": { "field": "Date", "direction": "desc" }
}
```

If `truncated` is true, call again with `next_cursor` as `cursor` and the same filters and sort. Bodies are left out unless you pass `include_body`; prefer `get_document` for the few rows you need.

## Adding rows

Use `create_document` with `collection`, not `folder`. Give fields by name, with the options the overview lists:

```json
{
	"project": "my-project",
	"collection": "Decisions",
	"title": "Store orders in one relational database",
	"properties": {
		"Status": "Accepted",
		"Area": "Architecture",
		"Date": "2026-09-03"
	},
	"body": "..."
}
```

| Field type     | Value                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `date`         | `"YYYY-MM-DD"`                                                                                                                           |
| `select`       | One of the listed options                                                                                                                |
| `multi_select` | A list of listed options                                                                                                                 |
| `relation`     | A list of document ids, from this project, its parent, its sub-projects or `shared`, and from the target collection if the field has one |
| `checkbox`     | `true` or `false`                                                                                                                        |

## Recording a decision

Add a row to Decisions whenever a choice would be hard to reverse or its reasons easy to forget. Use this body:

```markdown
## Context

What made this decision necessary.

## Decision

What we chose.

## Alternatives

What else we considered, and why not.

## Consequences

What this makes easier, harder or impossible.
```

Only use Accepted when the user or team has agreed; otherwise Proposed. Keep a rejected proposal as Rejected, with the reason: it saves someone proposing it again. If Status has no Rejected option, add it with `update_collection`. When a decision is replaced, don't rewrite it: add a new row, link both through Related, and set the old one to Superseded.

## Creating a collection

Create one when you have, or expect, several similar items with the same properties. Start with few fields, since adding one later is easy. Give it a description that says what a row is.

`update_collection` with `fields` replaces the whole list. Send every field you want to keep, with its `id`, and the collection's `version` as `base_version`. If it answers `in_use`, values would be hidden: ask the user before passing `force`.
