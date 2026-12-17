# skelton-indexer: reads source code with tree-sitter and writes the graph to SQLite.
# Every dependency is compiled into one standalone executable (no DLL, no runtime to install).
cmake_minimum_required(VERSION 3.28)
project(skelton_indexer VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_C_STANDARD 11)
if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Release)
endif()
# Windows: link the C runtime statically so the .exe runs on a machine without Visual Studio.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

include(FetchContent)
set(FETCHCONTENT_QUIET ON)

# --- Pinned dependencies -----------------------------------------------------
FetchContent_Declare(tree_sitter
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter.git
  GIT_TAG v0.27.3 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_typescript
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-typescript.git
  GIT_TAG v0.23.2 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_javascript
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-javascript.git
  GIT_TAG v0.25.0 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_python
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-python.git
  GIT_TAG v0.25.0 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_go
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-go.git
  GIT_TAG v0.25.0 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_rust
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-rust.git
  GIT_TAG v0.24.2 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_java
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-java.git
  GIT_TAG v0.23.5 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_csharp
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-c-sharp.git
  GIT_TAG v0.25.0 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_kotlin
  GIT_REPOSITORY https://github.com/fwcd/tree-sitter-kotlin.git
  GIT_TAG 0.3.8 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_php
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-php.git
  GIT_TAG v0.25.2 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(ts_ruby
  GIT_REPOSITORY https://github.com/tree-sitter/tree-sitter-ruby.git
  GIT_TAG v0.23.1 GIT_SHALLOW TRUE
  SOURCE_SUBDIR skelton-sources-only)
FetchContent_Declare(sqlite
  URL https://www.sqlite.org/2026/sqlite-amalgamation-3550000.zip
  URL_HASH SHA3_256=d1ae05ff834bde94ce8d795034d3727ea12fae09711b96703539ba580b824214
  SOURCE_SUBDIR skelton-sources-only)

# SOURCE_SUBDIR points to a folder that does not exist: FetchContent then only downloads
# the sources, and we compile them ourselves below instead of using their own build files.
FetchContent_MakeAvailable(tree_sitter ts_typescript ts_javascript ts_python ts_go ts_rust ts_java ts_csharp ts_kotlin ts_php ts_ruby sqlite)

# --- Third-party C libraries -------------------------------------------------
add_library(tree_sitter_core STATIC ${tree_sitter_SOURCE_DIR}/lib/src/lib.c)
target_include_directories(tree_sitter_core
  PUBLIC ${tree_sitter_SOURCE_DIR}/lib/include
  PRIVATE ${tree_sitter_SOURCE_DIR}/lib/src ${tree_sitter_SOURCE_DIR}/lib/src/wasm)

add_library(grammars STATIC
  ${ts_typescript_SOURCE_DIR}/typescript/src/parser.c
  ${ts_typescript_SOURCE_DIR}/typescript/src/scanner.c
  ${ts_typescript_SOURCE_DIR}/tsx/src/parser.c
  ${ts_typescript_SOURCE_DIR}/tsx/src/scanner.c
  ${ts_javascript_SOURCE_DIR}/src/parser.c
  ${ts_javascript_SOURCE_DIR}/src/scanner.c
  ${ts_python_SOURCE_DIR}/src/parser.c
  ${ts_python_SOURCE_DIR}/src/scanner.c
  ${ts_go_SOURCE_DIR}/src/parser.c
  ${ts_rust_SOURCE_DIR}/src/parser.c
  ${ts_rust_SOURCE_DIR}/src/scanner.c
  ${ts_java_SOURCE_DIR}/src/parser.c
  ${ts_csharp_SOURCE_DIR}/src/parser.c
  ${ts_csharp_SOURCE_DIR}/src/scanner.c
  ${ts_kotlin_SOURCE_DIR}/src/parser.c
  ${ts_kotlin_SOURCE_DIR}/src/scanner.c
  ${ts_php_SOURCE_DIR}/php/src/parser.c
  ${ts_php_SOURCE_DIR}/php/src/scanner.c
  ${ts_ruby_SOURCE_DIR}/src/parser.c
  ${ts_ruby_SOURCE_DIR}/src/scanner.c)
# Each grammar includes "tree_sitter/parser.h" from its own src/ folder.
set_source_files_properties(
  ${ts_typescript_SOURCE_DIR}/typescript/src/parser.c ${ts_typescript_SOURCE_DIR}/typescript/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_typescript_SOURCE_DIR}/typescript/src)
set_source_files_properties(
  ${ts_typescript_SOURCE_DIR}/tsx/src/parser.c ${ts_typescript_SOURCE_DIR}/tsx/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_typescript_SOURCE_DIR}/tsx/src)
set_source_files_properties(
  ${ts_javascript_SOURCE_DIR}/src/parser.c ${ts_javascript_SOURCE_DIR}/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_javascript_SOURCE_DIR}/src)
set_source_files_properties(
  ${ts_python_SOURCE_DIR}/src/parser.c ${ts_python_SOURCE_DIR}/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_python_SOURCE_DIR}/src)
set_source_files_properties(${ts_go_SOURCE_DIR}/src/parser.c PROPERTIES INCLUDE_DIRECTORIES ${ts_go_SOURCE_DIR}/src)
set_source_files_properties(
  ${ts_rust_SOURCE_DIR}/src/parser.c ${ts_rust_SOURCE_DIR}/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_rust_SOURCE_DIR}/src)
set_source_files_properties(${ts_java_SOURCE_DIR}/src/parser.c PROPERTIES INCLUDE_DIRECTORIES ${ts_java_SOURCE_DIR}/src)
set_source_files_properties(
  ${ts_csharp_SOURCE_DIR}/src/parser.c ${ts_csharp_SOURCE_DIR}/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_csharp_SOURCE_DIR}/src)
set_source_files_properties(
  ${ts_kotlin_SOURCE_DIR}/src/parser.c ${ts_kotlin_SOURCE_DIR}/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_kotlin_SOURCE_DIR}/src)
set_source_files_properties(
  ${ts_php_SOURCE_DIR}/php/src/parser.c ${ts_php_SOURCE_DIR}/php/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES "${ts_php_SOURCE_DIR}/php/src;${ts_php_SOURCE_DIR}/common")
set_source_files_properties(
  ${ts_ruby_SOURCE_DIR}/src/parser.c ${ts_ruby_SOURCE_DIR}/src/scanner.c
  PROPERTIES INCLUDE_DIRECTORIES ${ts_ruby_SOURCE_DIR}/src)

add_library(sqlite3 STATIC ${sqlite_SOURCE_DIR}/sqlite3.c)
target_include_directories(sqlite3 PUBLIC ${sqlite_SOURCE_DIR})
target_compile_definitions(sqlite3 PRIVATE
  SQLITE_ENABLE_FTS5 SQLITE_THREADSAFE=1 SQLITE_DQS=0 SQLITE_OMIT_LOAD_EXTENSION)

# Third-party code is not ours to fix: silence its warnings.
foreach(lib tree_sitter_core grammars sqlite3)
  if(MSVC)
    target_compile_options(${lib} PRIVATE /w)
  else()
    target_compile_options(${lib} PRIVATE -w)
  endif()
endforeach()

# --- skelton-indexer ---------------------------------------------------------
add_executable(skelton-indexer
  src/main.cpp
  src/cli_args.cpp
  src/app/incremental_links.cpp
  src/app/indexer.cpp
  src/extract/common.cpp
  src/extract/extractor.cpp
  src/extract/lang/csharp.cpp
  src/extract/lang/go.cpp
  src/extract/lang/java.cpp
  src/extract/lang/kotlin.cpp
  src/extract/lang/php.cpp
  src/extract/lang/python.cpp
  src/extract/lang/ruby.cpp
  src/extract/lang/rust.cpp
  src/extract/lang/typescript.cpp
  src/extract/lang/typescript_imports.cpp
  src/files/file_walker.cpp
  src/files/ignore_rules.cpp
  src/resolve/module_config.cpp
  src/resolve/module_resolver.cpp
  src/resolve/resolver.cpp
  src/resolve/resolver_data.cpp
  src/store/database.cpp
  src/store/store.cpp
  src/util/json_reader.cpp
  src/util/json_writer.cpp
  src/util/text_utils.cpp)
# Includes are written from src/: #include "extract/extractor.h".
target_include_directories(skelton-indexer PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_link_libraries(skelton-indexer PRIVATE tree_sitter_core grammars sqlite3)
target_compile_definitions(skelton-indexer PRIVATE SKELTON_VERSION="${PROJECT_VERSION}")
find_package(Threads REQUIRED)
target_link_libraries(skelton-indexer PRIVATE Threads::Threads)

if(MSVC)
  target_compile_options(skelton-indexer PRIVATE /W4 /utf-8 /permissive-)
else()
  target_compile_options(skelton-indexer PRIVATE -Wall -Wextra -Wpedantic)
endif()
if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" AND NOT APPLE)
  target_link_options(skelton-indexer PRIVATE -static-libstdc++ -static-libgcc)
endif()

# Always put the binary in build/bin/ (no Release/ subfolder with Visual Studio).
set_target_properties(skelton-indexer PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "$<1:${CMAKE_BINARY_DIR}/bin>")
