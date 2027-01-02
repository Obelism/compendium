# Where things go

Read the folder descriptions in `get_project_overview` first. They are specific to the project and win over this guide.

## The starter folders

These are the defaults. A project can have others, as the web app's Settings decide what new projects start with: the overview is what counts.

| Folder       | Answers                  | Examples                                                  |
| ------------ | ------------------------ | --------------------------------------------------------- |
| Strategy     | Why, and what we build   | Goals, positioning, scope, roadmap, pricing               |
| Research     | What we learned          | Interviews, competitors, benchmarks, analytics findings   |
| Design       | How it looks and behaves | User flows, visual design, brand, components, content     |
| Architecture | How it is built          | System design, data model, integrations, technical limits |
| Operations   | How it runs              | Deploys, environments, runbooks, who has access           |

**Keep strategy, design and architecture apart.** When a subject touches more than one, write a document for each and link them. For a new checkout: the reason for it goes in Strategy, the flow in Design, the payment integration in Architecture.

## Document, row or shared

- **A document in a folder** for something you read as a whole: an explanation, a plan, a runbook.
- **A row in a collection** for one of many similar things you want to filter or sort: decisions, links, vendors, experiments. A row has a full body too.
- **The parent project** for knowledge that holds for all its sub-projects.
- **The `shared` project** for knowledge that holds beyond one project and its sub-projects: conventions, tools, reusable solutions. Don't copy it into each project; link to it.

## Folders

- Add a subfolder when a folder holds several documents on one subject, such as `Architecture/Payments`. Don't create a folder for a single document.
- Give every new folder a one-line description of what belongs there. Other agents file by it.
- Keep it shallow: two or three levels is usually enough.
- `create_folder` takes a path and creates missing parents. Check the overview first, so you don't create a near-duplicate.

## Titles and tags

- Name the subject, so it can be found: "Order storage", not "Notes" or "Update March".
- No dates or version numbers in titles. Every save already keeps a version.
- Use tags for subjects that cross folders, such as `checkout`. Reuse existing tags.
