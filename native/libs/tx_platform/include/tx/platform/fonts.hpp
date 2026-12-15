// spec: NATIVE_STACK §7, ARCHITECTURE §4.4 (DirectWrite / CoreText system fonts)
#pragma once

#include <string>
#include <vector>

namespace tx::platform {

struct FontFamily {
  std::string family;
  std::vector<std::string> styles;
};

std::vector<FontFamily> list_system_fonts();

} // namespace tx::platform
