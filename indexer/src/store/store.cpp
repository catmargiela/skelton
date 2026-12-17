#include "store/store.h"

#include <vector>

#include "util/text_utils.h"

namespace skelton {

std::unordered_map<std::string, StoredFile> loadStoredFiles(Database& db) {
  std::unordered_map<std::string, StoredFile> files;
  Statement query = db.prepare("SELECT id, path, hash, size, mtime FROM files");
  while (query.step()) {
    files[query.columnText(1)] = {query.columnInt(0), query.columnText(2), query.columnInt(3), query.columnInt(4)};
  }
  return files;
}

FileWriter::FileWriter(Database& db)
    : db_(db),
      deleteFile_(db.prepare("DELETE FROM files WHERE id = ?")),
      touchFile_(db.prepare("UPDATE files SET mtime = ? WHERE id = ?")),
      insertFile_(db.prepare(
          "INSERT INTO files(path, language, hash, size, mtime, line_count, has_errors, indexed_at) "
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?)")),
      insertNode_(db.prepare(
          "INSERT INTO nodes(file_id, parent_id, kind, name, qualified_name, signature, doc, terms, "
          "start_line, end_line, exported) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")),
      insertEdge_(db.prepare(
          "INSERT OR IGNORE INTO edges(source_id, target_id, kind, confidence, line) VALUES (?, ?, ?, ?, ?)")),
      insertRef_(db.prepare(
          "INSERT INTO refs(file_id, source_id, kind, name, object_name, line) VALUES (?, ?, ?, ?, ?, ?)")),
      insertBinding_(db.prepare(
          "INSERT INTO bindings(file_id, local_name, imported_name, specifier, re_export, line) "
          "VALUES (?, ?, ?, ?, ?, ?)")),
      insertImport_(db.prepare("INSERT INTO file_imports(file_id, specifier, line) VALUES (?, ?, ?)")) {}

void FileWriter::remove(std::int64_t fileId) { deleteFile_.bind(1, fileId).run(); }

void FileWriter::touch(std::int64_t fileId, std::int64_t mtime) { touchFile_.bind(1, mtime).bind(2, fileId).run(); }

void FileWriter::write(const SourceFile& file, const std::string& hash, const FileExtract& extract,
                       std::int64_t now) {
  const Symbol& fileSymbol = extract.symbols.front();
  insertFile_.bind(1, file.relPath).bind(2, file.language).bind(3, hash).bind(4, file.size).bind(5, file.mtime)
      .bind(6, static_cast<std::int64_t>(fileSymbol.endLine))
      .bind(7, static_cast<std::int64_t>(extract.hasSyntaxErrors ? 1 : 0)).bind(8, now).run();
  const std::int64_t fileId = db_.lastInsertId();

  // Local symbol index -> database node id. Parents always come before their children.
  std::vector<std::int64_t> nodeIds(extract.symbols.size(), 0);
  for (std::size_t i = 0; i < extract.symbols.size(); ++i) {
    const Symbol& s = extract.symbols[i];
    insertNode_.bind(1, fileId);
    if (s.parent < 0) {
      insertNode_.bindNull(2);
    } else {
      insertNode_.bind(2, nodeIds[static_cast<std::size_t>(s.parent)]);
    }
    insertNode_.bind(3, s.kind).bind(4, s.name).bind(5, s.qualifiedName).bind(6, s.signature).bind(7, s.doc)
        .bind(8, s.kind == "file" ? std::string() : identifierTerms(s.name))
        .bind(9, static_cast<std::int64_t>(s.startLine)).bind(10, static_cast<std::int64_t>(s.endLine))
        .bind(11, static_cast<std::int64_t>(s.exported)).run();
    nodeIds[i] = db_.lastInsertId();
    if (s.parent >= 0) {  // "contains" edges are read straight from the nesting in the code
      insertEdge_.bind(1, nodeIds[static_cast<std::size_t>(s.parent)]).bind(2, nodeIds[i]).bind(3, "contains")
          .bind(4, "EXTRACTED").bind(5, static_cast<std::int64_t>(s.startLine)).run();
    }
  }
  for (const Reference& r : extract.refs) {
    insertRef_.bind(1, fileId).bind(2, nodeIds[static_cast<std::size_t>(r.source)]).bind(3, r.kind).bind(4, r.name)
        .bind(5, r.objectName).bind(6, static_cast<std::int64_t>(r.line)).run();
  }
  for (const ImportBinding& b : extract.bindings) {
    insertBinding_.bind(1, fileId).bind(2, b.localName).bind(3, b.importedName).bind(4, b.specifier)
        .bind(5, static_cast<std::int64_t>(b.reExport ? 1 : 0)).bind(6, static_cast<std::int64_t>(b.line)).run();
  }
  for (const ImportSpec& spec : extract.imports) {
    insertImport_.bind(1, fileId).bind(2, spec.specifier).bind(3, static_cast<std::int64_t>(spec.line)).run();
  }
}

}  // namespace skelton
