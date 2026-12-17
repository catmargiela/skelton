// The graph schema. Kept in one place: the TypeScript side reads these tables as they are.
#pragma once

namespace skelton {

inline constexpr const char* kSchemaSql = R"SQL(
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per indexed source file.
CREATE TABLE files (
  id          INTEGER PRIMARY KEY,
  path        TEXT NOT NULL UNIQUE,   -- relative to the project root, '/' separators
  language    TEXT NOT NULL,
  hash        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  mtime       INTEGER NOT NULL,
  line_count  INTEGER NOT NULL,
  has_errors  INTEGER NOT NULL DEFAULT 0,
  indexed_at  INTEGER NOT NULL        -- unix seconds
);

-- Graph nodes: the file itself and every symbol declared in it.
CREATE TABLE nodes (
  id              INTEGER PRIMARY KEY,
  file_id         INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  parent_id       INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,  -- file, function, method, class, interface, type, enum, variable
  name            TEXT NOT NULL,
  qualified_name  TEXT NOT NULL,
  signature       TEXT NOT NULL DEFAULT '',
  doc             TEXT NOT NULL DEFAULT '',
  terms           TEXT NOT NULL DEFAULT '',  -- name split into words, for search ("getUser" -> "get user")
  start_line      INTEGER NOT NULL,
  end_line        INTEGER NOT NULL,
  exported        INTEGER NOT NULL DEFAULT 0  -- 0 no, 1 named export, 2 default export
);
CREATE INDEX nodes_file ON nodes(file_id);
CREATE INDEX nodes_name ON nodes(name);
CREATE INDEX nodes_parent ON nodes(parent_id);

-- Graph edges. confidence: EXTRACTED (read in the code) or INFERRED (best guess).
CREATE TABLE edges (
  id          INTEGER PRIMARY KEY,
  source_id   INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  target_id   INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,  -- contains, imports, calls, instantiates, renders, extends, implements
  confidence  TEXT NOT NULL CHECK (confidence IN ('EXTRACTED', 'INFERRED')),
  line        INTEGER,
  UNIQUE (source_id, target_id, kind)
);
CREATE INDEX edges_target ON edges(target_id, kind);
CREATE INDEX edges_kind ON edges(kind);

-- Raw facts kept from parsing, so edges can be recomputed when other files change.
CREATE TABLE refs (
  id           INTEGER PRIMARY KEY,
  file_id      INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  source_id    INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,  -- call, new, render, extends, implements
  name         TEXT NOT NULL,
  object_name  TEXT NOT NULL DEFAULT '',
  line         INTEGER NOT NULL
);
CREATE INDEX refs_file ON refs(file_id);
CREATE INDEX refs_source ON refs(source_id);  -- ON DELETE CASCADE from nodes needs it
-- refs_name and refs_inheritance are created by ensureSchema (also on older databases).

CREATE TABLE bindings (
  id             INTEGER PRIMARY KEY,
  file_id        INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  local_name     TEXT NOT NULL,
  imported_name  TEXT NOT NULL,
  specifier      TEXT NOT NULL,
  re_export      INTEGER NOT NULL DEFAULT 0,
  line           INTEGER NOT NULL
);
CREATE INDEX bindings_file ON bindings(file_id);

CREATE TABLE file_imports (
  id         INTEGER PRIMARY KEY,
  file_id    INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  specifier  TEXT NOT NULL,
  line       INTEGER NOT NULL
);
CREATE INDEX file_imports_file ON file_imports(file_id);

-- Full-text search over symbols (kept in sync with nodes by the triggers below).
CREATE VIRTUAL TABLE nodes_fts USING fts5(
  name, qualified_name, terms, doc,
  content = 'nodes', content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
CREATE TRIGGER nodes_ai AFTER INSERT ON nodes BEGIN
  INSERT INTO nodes_fts(rowid, name, qualified_name, terms, doc)
  VALUES (new.id, new.name, new.qualified_name, new.terms, new.doc);
END;
CREATE TRIGGER nodes_ad AFTER DELETE ON nodes BEGIN
  INSERT INTO nodes_fts(nodes_fts, rowid, name, qualified_name, terms, doc)
  VALUES ('delete', old.id, old.name, old.qualified_name, old.terms, old.doc);
END;
)SQL";

}  // namespace skelton
