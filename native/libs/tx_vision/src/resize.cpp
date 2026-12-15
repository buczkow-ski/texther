// spec: NATIVE_STACK §6.2
#include "tx/vision/resize.hpp"

#include <algorithm>
#include <cmath>

namespace tx::vision {

Gray32f resize_area(const Gray32f& src, int dst_width, int dst_height) {
  if (src.empty() || dst_width <= 0 || dst_height <= 0) return {};
  if (src.width == dst_width && src.height == dst_height) return src;

  Gray32f dst(dst_width, dst_height);
  const float sx = static_cast<float>(src.width) / static_cast<float>(dst_width);
  const float sy = static_cast<float>(src.height) / static_cast<float>(dst_height);

  for (int y = 0; y < dst_height; ++y) {
    const float y0 = static_cast<float>(y) * sy;
    const float y1 = static_cast<float>(y + 1) * sy;
    const int iy0 = std::clamp(static_cast<int>(std::floor(y0)), 0, src.height - 1);
    const int iy1 = std::clamp(static_cast<int>(std::ceil(y1)), iy0 + 1, src.height);
    for (int x = 0; x < dst_width; ++x) {
      const float x0 = static_cast<float>(x) * sx;
      const float x1 = static_cast<float>(x + 1) * sx;
      const int ix0 = std::clamp(static_cast<int>(std::floor(x0)), 0, src.width - 1);
      const int ix1 = std::clamp(static_cast<int>(std::ceil(x1)), ix0 + 1, src.width);

      float sum = 0.0f;
      float wsum = 0.0f;
      for (int py = iy0; py < iy1; ++py) {
        const float wy = std::min(y1, static_cast<float>(py + 1)) - std::max(y0, static_cast<float>(py));
        if (wy <= 0.0f) continue;
        for (int px = ix0; px < ix1; ++px) {
          const float wx = std::min(x1, static_cast<float>(px + 1)) - std::max(x0, static_cast<float>(px));
          if (wx <= 0.0f) continue;
          const float w = wx * wy;
          sum += src.at(px, py) * w;
          wsum += w;
        }
      }
      dst.at(x, y) = wsum > 0.0f ? (sum / wsum) : src.sample_bilinear((x0 + x1) * 0.5f, (y0 + y1) * 0.5f);
    }
  }
  return dst;
}

Gray32f resize_to_width(const Gray32f& src, int target_width) {
  if (src.empty() || target_width <= 0 || src.width <= target_width) return src;
  const int target_height = std::max(1, static_cast<int>(std::llround(
      static_cast<double>(src.height) * static_cast<double>(target_width) / static_cast<double>(src.width))));
  return resize_area(src, target_width, target_height);
}

} // namespace tx::vision
