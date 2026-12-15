// spec: NATIVE_STACK §6.3 (Shi-Tomasi corners with sub-pixel quadratic refinement)
#pragma once

#include <array>
#include <vector>

#include "tx/vision/image.hpp"

namespace tx::vision {

struct FeatureOptions {
  int max_features = 200;
  float quality_level = 0.01f;
  float min_distance_px = 7.0f;
};

bool point_in_quad(Point2f p, const std::array<Point2f, 4>& quad);
std::array<Point2f, 4> shrink_quad(const std::array<Point2f, 4>& quad, float fraction = 0.05f);

std::vector<Point2f> detect_shi_tomasi(const Gray32f& img,
                                       const Rectf& roi_px,
                                       const FeatureOptions& opts = {});

std::vector<Point2f> detect_shi_tomasi_quad(const Gray32f& img,
                                            const std::array<Point2f, 4>& quad_px,
                                            const FeatureOptions& opts = {});

} // namespace tx::vision
