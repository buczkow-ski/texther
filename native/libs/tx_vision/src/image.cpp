// spec: NATIVE_STACK §6.2, §6.4
#include "tx/vision/image.hpp"

#include <algorithm>
#include <cmath>

namespace tx::vision {

float Gray32f::sample_bilinear(float x, float y) const noexcept {
  if (empty()) return 0.0f;
  const float cx = std::clamp(x, 0.0f, static_cast<float>(width - 1));
  const float cy = std::clamp(y, 0.0f, static_cast<float>(height - 1));
  const int x0 = static_cast<int>(std::floor(cx));
  const int y0 = static_cast<int>(std::floor(cy));
  const int x1 = std::min(width - 1, x0 + 1);
  const int y1 = std::min(height - 1, y0 + 1);
  const float fx = cx - static_cast<float>(x0);
  const float fy = cy - static_cast<float>(y0);

  const float v00 = at(x0, y0);
  const float v10 = at(x1, y0);
  const float v01 = at(x0, y1);
  const float v11 = at(x1, y1);
  const float top = v00 + fx * (v10 - v00);
  const float bot = v01 + fx * (v11 - v01);
  return top + fy * (bot - top);
}

Gray32f bgra_to_luma_rec709(std::span<const uint8_t> bgra, int width, int height) {
  Gray32f out(width, height);
  const size_t n = static_cast<size_t>(width) * static_cast<size_t>(height);
  constexpr float kInv255 = 1.0f / 255.0f;
  for (size_t i = 0; i < n && i * 4 + 3 < bgra.size(); ++i) {
    const float b = static_cast<float>(bgra[i * 4 + 0]) * kInv255;
    const float g = static_cast<float>(bgra[i * 4 + 1]) * kInv255;
    const float r = static_cast<float>(bgra[i * 4 + 2]) * kInv255;
    out.data[i] = 0.2126f * r + 0.7152f * g + 0.0722f * b;
  }
  return out;
}

Gray32f rgba_to_luma_rec709(std::span<const uint8_t> rgba, int width, int height) {
  Gray32f out(width, height);
  const size_t n = static_cast<size_t>(width) * static_cast<size_t>(height);
  constexpr float kInv255 = 1.0f / 255.0f;
  for (size_t i = 0; i < n && i * 4 + 3 < rgba.size(); ++i) {
    const float r = static_cast<float>(rgba[i * 4 + 0]) * kInv255;
    const float g = static_cast<float>(rgba[i * 4 + 1]) * kInv255;
    const float b = static_cast<float>(rgba[i * 4 + 2]) * kInv255;
    out.data[i] = 0.2126f * r + 0.7152f * g + 0.0722f * b;
  }
  return out;
}

std::array<uint32_t, 256> compute_luma_histogram(const Gray32f& img) {
  std::array<uint32_t, 256> hist{};
  for (float v : img.data) {
    const int bin = std::clamp(static_cast<int>(std::lrintf(v * 255.0f)), 0, 255);
    hist[static_cast<size_t>(bin)] += 1;
  }
  return hist;
}

} // namespace tx::vision
