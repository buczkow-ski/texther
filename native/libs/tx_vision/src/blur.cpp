// spec: NATIVE_STACK §6.2
#include "tx/vision/blur.hpp"

#include <algorithm>
#include <cmath>
#include <vector>

namespace tx::vision {

namespace {

Gray32f convolve_separable(const Gray32f& src, const std::vector<float>& k) {
  if (src.empty() || k.empty()) return src;
  const int r = static_cast<int>(k.size() / 2);
  Gray32f tmp(src.width, src.height);
  for (int y = 0; y < src.height; ++y) {
    for (int x = 0; x < src.width; ++x) {
      float sum = 0.0f;
      for (int i = -r; i <= r; ++i) {
        const int sx = std::clamp(x + i, 0, src.width - 1);
        sum += src.at(sx, y) * k[static_cast<size_t>(i + r)];
      }
      tmp.at(x, y) = sum;
    }
  }
  Gray32f dst(src.width, src.height);
  for (int y = 0; y < src.height; ++y) {
    for (int x = 0; x < src.width; ++x) {
      float sum = 0.0f;
      for (int i = -r; i <= r; ++i) {
        const int sy = std::clamp(y + i, 0, src.height - 1);
        sum += tmp.at(x, sy) * k[static_cast<size_t>(i + r)];
      }
      dst.at(x, y) = sum;
    }
  }
  return dst;
}

} // namespace

Gray32f gaussian_blur(const Gray32f& src, float sigma) {
  if (src.empty() || sigma <= 0.05f) return src;
  const int r = std::max(1, static_cast<int>(std::ceil(sigma * 3.0f)));
  std::vector<float> k(static_cast<size_t>(2 * r + 1));
  float sum = 0.0f;
  const float inv2s2 = 1.0f / (2.0f * sigma * sigma);
  for (int i = -r; i <= r; ++i) {
    const float v = std::exp(-static_cast<float>(i * i) * inv2s2);
    k[static_cast<size_t>(i + r)] = v;
    sum += v;
  }
  for (float& v : k) v /= sum;
  return convolve_separable(src, k);
}

Gray32f binomial_blur_5(const Gray32f& src) {
  static const std::vector<float> k = {1.0f / 16.0f, 4.0f / 16.0f, 6.0f / 16.0f, 4.0f / 16.0f, 1.0f / 16.0f};
  return convolve_separable(src, k);
}

void scharr_gradients(const Gray32f& src, Gray32f& gx, Gray32f& gy) {
  gx = Gray32f(src.width, src.height, 0.0f);
  gy = Gray32f(src.width, src.height, 0.0f);
  if (src.width < 3 || src.height < 3) return;
  // Normalised Scharr kernel (/32) so magnitude equals finite pixel derivative
  constexpr float kNorm = 1.0f / 32.0f;
  for (int y = 1; y + 1 < src.height; ++y) {
    for (int x = 1; x + 1 < src.width; ++x) {
      const float tl = src.at(x - 1, y - 1);
      const float tc = src.at(x, y - 1);
      const float tr = src.at(x + 1, y - 1);
      const float ml = src.at(x - 1, y);
      const float mr = src.at(x + 1, y);
      const float bl = src.at(x - 1, y + 1);
      const float bc = src.at(x, y + 1);
      const float br = src.at(x + 1, y + 1);
      gx.at(x, y) = (3.0f * (tr - tl + br - bl) + 10.0f * (mr - ml)) * kNorm;
      gy.at(x, y) = (3.0f * (bl - tl + br - tr) + 10.0f * (bc - tc)) * kNorm;
    }
  }
}

} // namespace tx::vision
