// One walker per language family, all filling the same FileExtract. Internal to the extractor.
#pragma once

#include "extractor_internal.h"

namespace skelton::detail {

void extractPython(TSNode root, std::string_view source, FileExtract& out);

}  // namespace skelton::detail
