// spec: NATIVE_STACK §6.4 (Tight bounding box of pixels with alpha > 8/255)
#include "tx/vision/alpha_bounds.hpp"

#include <algorithm>

namespace tx::vision {

AlphaBoundsResult compute_alpha_bounds(const tx::image::RgbaImage& img, uint8_t alpha_threshold) {
  AlphaBoundsResult res;
  res.image_width = img.width;
  res.image_height = img.height;
  if (img.width <= 0 || img.height <= 0) return res;

  int min_x = img.width;
  int min_y = img.height;
  int max_x = -1;
  int max_y = -1;

  for (int y = 0; y < img.height; ++y) {
    for (int x = 0; x < img.width; ++x) {
      const size_t idx = (static_cast<size_t>(y) * static_cast<size_t>(img.width) + static_cast<size_t>(x)) * 4U;
      if (idx + 3 < img.rgba.size() && img.rgba[idx + 3] > alpha_threshold) {
        if (x < min_x) min_x = x;
        if (y < min_y) min_y = y;
        if (x > max_x) max_x = x;
        if (y > max_y) max_y = y;
      }
    }
  }

  if (max_x >= min_x && max_y >= min_y) {
    res.empty = false;
    res.x = min_x;
    res.y = min_y;
    res.w = max_x - min_x + 1;
    res.h = max_y - min_y + 1;
  }
  return res;
}

} // namespace tx::vision
