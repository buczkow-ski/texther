// spec: NATIVE_STACK §6.4 (Heuristic Premiere "analysis required" banner overlay detector)
#include "tx/vision/banner_detect.hpp"

#include <algorithm>
#include <cmath>

#include "tx/vision/blur.hpp"

namespace tx::vision {

BannerDetectResult detect_premiere_banner(const Gray32f& luma) {
  BannerDetectResult res;
  if (luma.width < 64 || luma.height < 64) return res;

  Gray32f gx, gy;
  scharr_gradients(luma, gx, gy);

  // Inspect centred horizontal band candidates (width >= 40%, height 6-20%)
  const int cx0 = static_cast<int>(static_cast<float>(luma.width) * 0.25f);
  const int cx1 = static_cast<int>(static_cast<float>(luma.width) * 0.75f);
  const int band_w = cx1 - cx0;

  // Find contiguous vertical runs of rows whose centred strip has low median/mean luma (dark translucent fill)
  // and significant high-contrast edge density (text inside banner)
  std::vector<bool> banner_row(static_cast<size_t>(luma.height), false);
  std::vector<float> row_edge_density(static_cast<size_t>(luma.height), 0.0f);

  for (int y = 0; y < luma.height; ++y) {
    double dark_count = 0.0;
    double edge_count = 0.0;
    for (int x = cx0; x < cx1; ++x) {
      const float v = luma.at(x, y);
      if (v < 0.28f) dark_count += 1.0;
      const float g = std::hypot(gx.at(x, y), gy.at(x, y));
      if (g > 0.12f) edge_count += 1.0;
    }
    const float dark_ratio = static_cast<float>(dark_count / static_cast<double>(std::max(1, band_w)));
    const float edge_ratio = static_cast<float>(edge_count / static_cast<double>(std::max(1, band_w)));
    row_edge_density[static_cast<size_t>(y)] = edge_ratio;
    banner_row[static_cast<size_t>(y)] = (dark_ratio > 0.70f);
  }

  int best_y0 = 0, best_y1 = 0;
  float best_score = 0.0f;
  int y = 0;
  while (y < luma.height) {
    if (!banner_row[static_cast<size_t>(y)]) {
      ++y;
      continue;
    }
    const int y0 = y;
    while (y < luma.height && banner_row[static_cast<size_t>(y)]) ++y;
    const int y1 = y;
    const float h_frac = static_cast<float>(y1 - y0) / static_cast<float>(luma.height);
    if (h_frac < 0.06f || h_frac > 0.22f) continue;

    float edge_sum = 0.0f;
    for (int r = y0; r < y1; ++r) edge_sum += row_edge_density[static_cast<size_t>(r)];
    const float mean_edge = edge_sum / static_cast<float>(y1 - y0);
    if (mean_edge > 0.04f) {
      const float score = std::clamp(mean_edge * 6.0f, 0.0f, 1.0f);
      if (score > best_score) {
        best_score = score;
        best_y0 = y0;
        best_y1 = y1;
      }
    }
  }

  if (best_score >= 0.45f) {
    res.detected = true;
    res.confidence = best_score;
    res.box = Rectf{
        static_cast<float>(cx0) / static_cast<float>(luma.width),
        static_cast<float>(best_y0) / static_cast<float>(luma.height),
        static_cast<float>(band_w) / static_cast<float>(luma.width),
        static_cast<float>(best_y1 - best_y0) / static_cast<float>(luma.height),
    };
  }
  return res;
}

} // namespace tx::vision
