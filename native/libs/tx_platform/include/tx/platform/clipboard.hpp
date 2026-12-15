// spec: NATIVE_STACK §7, ARCHITECTURE §4.4
#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <span>
#include <string>
#include <vector>

#include "tx/base/result.hpp"
#include "tx/image/png_codec.hpp"

namespace tx::platform {

struct ClipboardState {
  bool has_image = false;
  std::vector<std::string> formats;
  std::optional<int> width;
  std::optional<int> height;
};

struct SavedClipboardImage {
  std::filesystem::path path;
  int width = 0;
  int height = 0;
};

// Pure CF_DIB / CF_DIBV5 decoder with strict bounds checking and XRGB alpha normalization.
Result<tx::image::RgbaImage> decode_dib_to_rgba(std::span<const uint8_t> dib_bytes);

ClipboardState query_clipboard_state();

// Saves clipboard image as PNG in `dir` using `basename` (never overwrites; appends -2, -3...).
Result<SavedClipboardImage> save_clipboard_image(const std::filesystem::path& dir,
                                                 const std::string& basename);

} // namespace tx::platform
