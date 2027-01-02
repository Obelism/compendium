# Connecting a repository

## 1. Create the project

Check `list_projects` first. Then `create_project` with a name and a description of one or two sentences: what it is and who it is for. This adds the starter folders and collections of this knowledge base's settings, by default five folders and the Decisions and Resources collections. Check `get_project_overview` for what was created.

### Sub-project or folder

Make something a sub-project, with `create_project` and `parent`, when it has its own repository, release or audience. Otherwise a folder is enough. There is one level of sub-projects. Knowledge that holds for all of them goes in the parent; what holds beyond the family goes in `shared`.

## 2. Point agents to it

Add this to the repository's `AGENTS.md` or `CLAUDE.md`, with the project's own slug:

```markdown
## Compendium

This project's strategy, research, design, architecture and operations knowledge is in the `compendium` MCP server, project `my-project`.

- Before starting: call `get_project_overview`, then search for the subject you are working on. Check Decisions before proposing a new direction.
- After finishing: save decisions and lasting knowledge there, updating existing documents where possible. Never store secrets.
- New to the tools? Call `get_guide`.
```

## 3. Bring in what already exists

Agree with the user which sources to use before you import: READMEs, `docs/`, decision records, design notes. Then, for each one:

1. Search for the subject, so running the import again doesn't create duplicates.
2. Decide per document where it belongs with the `filing` guide. Split documents that mix strategy, design and architecture.
3. Put each decision record in Decisions, with its original date and status. Use Superseded for one that was deprecated. Without that collection, use the folder that fits.
4. Add repositories, design files and dashboards to Resources, if the project has it.
5. Leave out secrets, generated files, outdated plans and anything that only makes sense next to the code.

Documentation that has to change together with the code should stay in the repository. Add a link to it in Resources instead of a copy.

When you are done, tell the user what you added, what you skipped, and what looked outdated or contradictory.
