#include "store/database.h"

#include <sqlite3.h>

#include <charconv>

#include "store/schema.sql.h"

namespace skelton {

namespace {

[[noreturn]] void fail(sqlite3* db, std::string_view what) {
  throw DatabaseError(std::string(what) + ": " + (db ? sqlite3_errmsg(db) : "out of memory"));
}

}  // namespace

// --- Statement ---------------------------------------------------------------

Statement::Statement(sqlite3* db, std::string_view sql) : db_(db) {
  if (sqlite3_prepare_v2(db_, sql.data(), static_cast<int>(sql.size()), &stmt_, nullptr) != SQLITE_OK) {
    fail(db_, "cannot prepare statement");
  }
}

Statement::~Statement() { sqlite3_finalize(stmt_); }

Statement::Statement(Statement&& other) noexcept : db_(other.db_), stmt_(other.stmt_) { other.stmt_ = nullptr; }

Statement& Statement::bind(int index, std::int64_t value) {
  if (sqlite3_bind_int64(stmt_, index, value) != SQLITE_OK) fail(db_, "cannot bind integer");
  return *this;
}

Statement& Statement::bind(int index, std::string_view value) {
  if (sqlite3_bind_text(stmt_, index, value.data(), static_cast<int>(value.size()), SQLITE_TRANSIENT) != SQLITE_OK) {
    fail(db_, "cannot bind text");
  }
  return *this;
}

Statement& Statement::bindNull(int index) {
  if (sqlite3_bind_null(stmt_, index) != SQLITE_OK) fail(db_, "cannot bind null");
  return *this;
}

bool Statement::step() {
  const int rc = sqlite3_step(stmt_);
  if (rc == SQLITE_ROW) return true;
  if (rc == SQLITE_DONE) return false;
  fail(db_, "statement failed");
}

void Statement::run() {
  while (step()) {
  }
  reset();
}

void Statement::reset() {
  sqlite3_reset(stmt_);
  sqlite3_clear_bindings(stmt_);
}

std::int64_t Statement::columnInt(int index) const { return sqlite3_column_int64(stmt_, index); }

std::string Statement::columnText(int index) const {
  const auto* text = reinterpret_cast<const char*>(sqlite3_column_text(stmt_, index));
  return text ? std::string(text, static_cast<std::size_t>(sqlite3_column_bytes(stmt_, index))) : std::string();
}

// --- Database ----------------------------------------------------------------

Database::Database(const std::string& utf8Path) {
  if (sqlite3_open_v2(utf8Path.c_str(), &db_, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nullptr) != SQLITE_OK) {
    const std::string message = db_ ? sqlite3_errmsg(db_) : "out of memory";
    sqlite3_close(db_);
    throw DatabaseError("cannot open database " + utf8Path + ": " + message);
  }
  sqlite3_busy_timeout(db_, 5000);  // the MCP server or the UI may be reading at the same time
  exec("PRAGMA journal_mode = WAL");
  exec("PRAGMA synchronous = NORMAL");
  exec("PRAGMA foreign_keys = ON");
}

Database::~Database() { sqlite3_close(db_); }

void Database::exec(std::string_view sql) {
  char* error = nullptr;
  const std::string text(sql);
  if (sqlite3_exec(db_, text.c_str(), nullptr, nullptr, &error) != SQLITE_OK) {
    const std::string message = error ? error : "unknown error";
    sqlite3_free(error);
    throw DatabaseError("SQL failed: " + message);
  }
}

std::int64_t Database::lastInsertId() const { return sqlite3_last_insert_rowid(db_); }

// Schema version of a skelton database, 0 for an empty file, -1 for any other SQLite database.
int Database::schemaVersion() {
  Statement tables(db_, "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'");
  if (!tables.step() || tables.columnInt(0) == 0) return 0;
  Statement hasMeta(db_, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'");
  if (!hasMeta.step()) return -1;
  Statement read(db_, "SELECT value FROM meta WHERE key = 'schema_version'");
  if (!read.step()) return -1;
  const std::string text = read.columnText(0);
  int version = 0;
  const auto [ptr, ec] = std::from_chars(text.data(), text.data() + text.size(), version);
  return ec == std::errc() && ptr == text.data() + text.size() && version > 0 ? version : -1;
}

namespace {
// Added after schema 2 shipped: created on old databases too, without a rebuild.
// Both serve the incremental link update (refs by name, inheritance refs project-wide).
constexpr const char* kLateIndexes =
    "CREATE INDEX IF NOT EXISTS refs_name ON refs(name);"
    "CREATE INDEX IF NOT EXISTS refs_inheritance ON refs(kind) WHERE kind IN ('extends', 'implements', 'new');";
}  // namespace

void Database::ensureSchema() {
  const int version = schemaVersion();
  if (version == kSchemaVersion) {
    exec(kLateIndexes);
    return;
  }
  if (version < 0) {  // never drop the tables of a database that is not ours (--db mistake)
    throw DatabaseError("this file is a database that skelton did not create; refusing to overwrite it");
  }

  // Unknown or older schema: the index is a cache, so rebuilding it loses nothing.
  exec("PRAGMA foreign_keys = OFF");  // has no effect inside a transaction: set it before
  Transaction tx(*this);
  std::string dropAll;
  {
    Statement objects(db_,
                      "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'view') "
                      "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'nodes_fts_%'");
    while (objects.step()) {
      dropAll += "DROP " + objects.columnText(0) + " IF EXISTS \"" + objects.columnText(1) + "\";";
    }
  }
  exec(dropAll);
  exec(kSchemaSql);
  Statement setVersion(db_, "INSERT INTO meta(key, value) VALUES ('schema_version', ?)");
  setVersion.bind(1, std::to_string(kSchemaVersion)).run();
  exec(kLateIndexes);
  tx.commit();
  exec("PRAGMA foreign_keys = ON");
}

}  // namespace skelton
