# Writing and editing documents

## Writing

- Write Markdown. The title is shown above the body, so don't repeat it as a heading.
- Start with the conclusion or a short summary, then the details.
- Keep to one subject per document. Split it when it grows into two.
- Say what is known, what is assumed, and where it comes from: a link, a file path or a person's role.
- Write for someone without your context. "We" and "recently" mean nothing later; use names and dates.
- Link to other documents as `[Order storage](/d/<id>)`. A document's `url` is for showing people; bodies keep the relative form, so links survive a change of domain.
- Raw HTML isn't shown and images aren't loaded. Use tables, lists and code blocks, and link to images.

## Editing

1. Call `get_document`. You need its `version` and its exact text.
2. Call `update_document` with that version as `base_version`.

Prefer `edits` to sending the whole `body`: it is shorter and can't lose text by accident.

```json
{
	"id": "<id>",
	"base_version": 4,
	"edits": [
		{ "old": "Totals are stored in euros", "new": "Totals are stored in cents" }
	]
}
```

- Each `old` must match exactly once, including spaces and line breaks. Add surrounding text if it matches more than once.
- Edits are applied in order, so a later one sees the result of an earlier one.
- To add text, repeat the line before it in `new`, followed by the addition.
- `tags` replaces the whole list. `properties` changes only the fields you pass; `null` clears one.

## When it is refused

- **`conflict`**: someone saved in the meantime. Read the document again, check that your change still makes sense, and reapply it to the new version. Never resend your old full body.
- **`edit_no_match`** or **`edit_not_unique`**: copy `old` again from `get_document`.
- **`too_large`**: split the document.

## Outdated documents

- Correct a document in place. The old text stays in its versions: see `list_revisions` and `get_revision`. While a person types in the web app, only about one version per 10 minutes is kept, so version numbers can skip.
- `archive_document` when it no longer applies. It leaves search and lists, and `restore_document` brings it back. Nothing is ever deleted for good.
- If a newer document replaces it, link to that one before archiving.
