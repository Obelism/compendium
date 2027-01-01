CREATE TABLE projects (
	id TEXT PRIMARY KEY,
	slug TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	CHECK (slug <> 'shared' OR status = 'active')
);

CREATE TABLE folders (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects (id),
	parent_id TEXT,
	name TEXT NOT NULL,
	name_key TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	position INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (id, project_id),
	FOREIGN KEY (parent_id, project_id) REFERENCES folders (id, project_id)
);
CREATE UNIQUE INDEX folders_sibling_name ON folders (project_id, COALESCE(parent_id, ''), name_key);
CREATE INDEX folders_parent ON folders (parent_id);

CREATE TABLE collections (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects (id),
	folder_id TEXT,
	name TEXT NOT NULL,
	name_key TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	fields TEXT NOT NULL DEFAULT '[]',
	version INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (id, project_id),
	FOREIGN KEY (folder_id, project_id) REFERENCES folders (id, project_id)
);
CREATE UNIQUE INDEX collections_sibling_name ON collections (project_id, COALESCE(folder_id, ''), name_key);

CREATE TABLE documents (
	-- explicit rowid: the search table joins on it and it must survive VACUUM and export
	seq INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	project_id TEXT NOT NULL REFERENCES projects (id),
	folder_id TEXT,
	collection_id TEXT,
	title TEXT NOT NULL,
	body TEXT NOT NULL DEFAULT '',
	properties TEXT NOT NULL DEFAULT '{}',
	tags TEXT NOT NULL DEFAULT '[]',
	version INTEGER NOT NULL DEFAULT 1,
	write_id TEXT NOT NULL,
	created_by TEXT NOT NULL,
	updated_by TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	archived_at TEXT,
	CHECK (folder_id IS NULL OR collection_id IS NULL),
	FOREIGN KEY (folder_id, project_id) REFERENCES folders (id, project_id),
	FOREIGN KEY (collection_id, project_id) REFERENCES collections (id, project_id)
);
CREATE INDEX documents_project ON documents (project_id, updated_at);
CREATE INDEX documents_folder ON documents (folder_id);
CREATE INDEX documents_collection ON documents (collection_id);

CREATE TABLE revisions (
	document_id TEXT NOT NULL REFERENCES documents (id),
	version INTEGER NOT NULL,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	properties TEXT NOT NULL,
	tags TEXT NOT NULL,
	author TEXT NOT NULL,
	source TEXT NOT NULL CHECK (source IN ('web', 'mcp')),
	created_at TEXT NOT NULL,
	PRIMARY KEY (document_id, version)
);

CREATE VIRTUAL TABLE documents_fts USING fts5 (
	title, body, tags, props,
	tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO projects (id, slug, name, description, status, created_at, updated_at)
VALUES (
	'shared000000', 'shared', 'Shared',
	'Knowledge that applies to all projects.',
	'active', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z'
);
