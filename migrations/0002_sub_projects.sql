-- One level of sub-projects. The service keeps it at one level; the checks here
-- cover what a single row can show.
ALTER TABLE projects ADD COLUMN parent_id TEXT REFERENCES projects (id)
	CHECK (parent_id IS NULL OR (parent_id <> id AND parent_id <> 'shared000000' AND slug <> 'shared'));
CREATE INDEX projects_parent ON projects (parent_id);
