// spec: NATIVE_STACK §6.4
#pragma once

#include "tx/image/png_codec.hpp"

namespace tx::vision {

struct AlphaBoundsResult {
  int x = 0;
  int y = 0;
  int w = 0;
  int h = 0;
  int image_width = 0;
  int image_height = 0;
  bool empty = true;
};

AlphaBoundsResult compute_alpha_bounds(const tx::image::RgbaImage& img, uint8_t alpha_threshold = 8);

} // namespace tx::vision
