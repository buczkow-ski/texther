// spec: NATIVE_STACK §6.2, §6.4
#pragma once

#include <array>
#include <cstdint>
#include <span>
#include <vector>

namespace tx::vision {

struct Point2f {
  float x = 0.0f;
  float y = 0.0f;
};

struct Rectf {
  float x = 0.0f;
  float y = 0.0f;
  float w = 0.0f;
  float h = 0.0f;
};

struct Gray32f {
  int width = 0;
  int height = 0;
  std::vector<float> data;

  Gray32f() = default;
  Gray32f(int w, int h, float fill = 0.0f)
      : width(w), height(h), data(static_cast<size_t>(w) * static_cast<size_t>(h), fill) {}

  [[nodiscard]] bool empty() const noexcept { return width <= 0 || height <= 0 || data.empty(); }
  [[nodiscard]] float& at(int x, int y) { return data[static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x)]; }
  [[nodiscard]] float at(int x, int y) const { return data[static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x)]; }
  [[nodiscard]] float sample_bilinear(float x, float y) const noexcept;
};

Gray32f bgra_to_luma_rec709(std::span<const uint8_t> bgra, int width, int height);
Gray32f rgba_to_luma_rec709(std::span<const uint8_t> rgba, int width, int height);
std::array<uint32_t, 256> compute_luma_histogram(const Gray32f& img);

} // namespace tx::vision
