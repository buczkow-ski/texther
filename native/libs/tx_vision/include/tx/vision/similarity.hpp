// spec: NATIVE_STACK §6.3 (4-DOF Umeyama similarity transform)
#pragma once

#include <optional>
#include <span>

#include "tx/vision/image.hpp"

namespace tx::vision {

struct Similarity2D {
  double tx = 0.0;
  double ty = 0.0;
  double rot = 0.0;   // radians
  double scale = 1.0;
};

Point2f apply_similarity(const Similarity2D& s, Point2f p);
Similarity2D compose_similarity(const Similarity2D& next, const Similarity2D& prev);
std::optional<Similarity2D> solve_similarity_umeyama(std::span<const Point2f> src, std::span<const Point2f> dst);

} // namespace tx::vision
