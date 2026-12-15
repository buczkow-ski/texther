// spec: NATIVE_STACK §6.4 (Heuristic Premiere "analysis required" banner overlay detector)
#pragma once

#include "tx/vision/image.hpp"

namespace tx::vision {

struct BannerDetectResult {
  bool detected = false;
  float confidence = 0.0f;
  Rectf box{0.0f, 0.0f, 0.0f, 0.0f}; // normalized 0..1
};

BannerDetectResult detect_premiere_banner(const Gray32f& luma);

} // namespace tx::vision
