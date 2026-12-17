// One walker per language family, all filling the same FileExtract, plus the helpers they share.
// Internal to the extractor.
#pragma once

#include "extract/internal.h"

namespace skelton::detail {

void extractTypeScript(TSNode root, std::string_view source, FileExtract& out);  // also JavaScript, TSX

void extractPython(TSNode root, std::string_view source, FileExtract& out);
void extractGo(TSNode root, std::string_view source, FileExtract& out);
void extractRust(TSNode root, std::string_view source, FileExtract& out);
void extractJava(TSNode root, std::string_view source, FileExtract& out);
void extractCSharp(TSNode root, std::string_view source, FileExtract& out);
void extractKotlin(TSNode root, std::string_view source, FileExtract& out);
void extractPhp(TSNode root, std::string_view source, FileExtract& out);
void extractRuby(TSNode root, std::string_view source, FileExtract& out);

// Comment lines right above a declaration, without their markers (//, #, /* */, ///).
std::string commentsAbove(TSNode decl, std::string_view source);

// A declaration up to its body, on one line, without a trailing '{' or ':'.
std::string headerOf(TSNode decl, TSNode body, std::string_view source);

// Adds a symbol; its qualified name is the parent's plus ".name" unless `qualifiedName` is given.
int addSymbol(FileExtract& out, int parent, std::string kind, std::string_view name, TSNode decl,
              std::string signature, std::string doc, Exported exported, std::string qualifiedName = {});

bool startsUppercase(std::string_view name);

}  // namespace skelton::detail
