// spec: NATIVE_STACK §6.4, §7 (WIC / ImageIO + portable uncompressed PNG fallback)
#pragma once

#include <cstdint>
#include <filesystem>
#include <span>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::image {

struct RgbaImage {
  int width = 0;
  int height = 0;
  std::vector<uint8_t> rgba; // width * height * 4, RGBA8 top-down
};

// Bilinearly downscales img so width <= max_width (returns copy unchanged if max_width <= 0 or already fits).
RgbaImage resize_rgba_max_width(const RgbaImage& img, int max_width);

Result<RgbaImage> decode_image_file(const std::filesystem::path& path);
Result<RgbaImage> decode_png_bytes(std::span<const uint8_t> bytes);
Result<std::vector<uint8_t>> encode_png_bytes(const RgbaImage& img);
Result<void> write_png_file(const std::filesystem::path& path, const RgbaImage& img);

} // namespace tx::image
