// Thin RAII wrapper over the SQLite C API, plus the graph schema.
#pragma once

#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>

struct sqlite3;
struct sqlite3_stmt;

namespace skelton {

// Bumped whenever the schema changes: an older database is then rebuilt from scratch.
constexpr int kSchemaVersion = 2;

class DatabaseError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

class Statement {
 public:
  Statement(sqlite3* db, std::string_view sql);
  ~Statement();
  Statement(const Statement&) = delete;
  Statement& operator=(const Statement&) = delete;
  Statement(Statement&& other) noexcept;

  // Parameters are 1-based, like in SQLite.
  Statement& bind(int index, std::int64_t value);
  Statement& bind(int index, std::string_view value);
  Statement& bindNull(int index);

  bool step();   // true while a row is available
  void run();    // step() for statements that return no row, then reset()
  void reset();  // ready to bind and run again

  std::int64_t columnInt(int index) const;  // 0-based, like in SQLite
  std::string columnText(int index) const;

 private:
  sqlite3* db_;
  sqlite3_stmt* stmt_ = nullptr;
};

class Database {
 public:
  explicit Database(const std::string& utf8Path);
  ~Database();
  Database(const Database&) = delete;
  Database& operator=(const Database&) = delete;

  void exec(std::string_view sql);
  Statement prepare(std::string_view sql) { return Statement(db_, sql); }
  std::int64_t lastInsertId() const;

  // Creates the tables, or rebuilds them when the schema version changed.
  // Throws if the file is a SQLite database that skelton did not create.
  void ensureSchema();

 private:
  int schemaVersion();
  sqlite3* db_ = nullptr;
};

// Commits on commit(); rolls back if destroyed before (for example on an exception).
class Transaction {
 public:
  explicit Transaction(Database& db) : db_(db) { db_.exec("BEGIN IMMEDIATE"); }
  ~Transaction() {
    if (!done_) {
      try { db_.exec("ROLLBACK"); } catch (...) {}  // already failing: keep the first error
    }
  }
  void commit() { db_.exec("COMMIT"); done_ = true; }

 private:
  Database& db_;
  bool done_ = false;
};

}  // namespace skelton
