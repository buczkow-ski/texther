// spec: NATIVE_STACK §6.3 (Deterministic fixed-seed RANSAC for homography & similarity)
#pragma once

#include <cstdint>
#include <optional>
#include <span>
#include <vector>

#include "tx/vision/homography.hpp"
#include "tx/vision/similarity.hpp"

namespace tx::vision {

struct HomographyRansacResult {
  Mat3 h = mat3_identity();
  std::vector<uint8_t> inliers;
  int inlier_count = 0;
  bool ok = false;
};

struct SimilarityRansacResult {
  Similarity2D sim{};
  std::vector<uint8_t> inliers;
  int inlier_count = 0;
  bool ok = false;
};

HomographyRansacResult estimate_homography_ransac(std::span<const Point2f> src,
                                                  std::span<const Point2f> dst,
                                                  double threshold_px = 2.0,
                                                  int max_iterations = 1000,
                                                  uint64_t seed = 0x5458484F4DULL);

SimilarityRansacResult estimate_similarity_ransac(std::span<const Point2f> src,
                                                  std::span<const Point2f> dst,
                                                  double threshold_px = 2.0,
                                                  int max_iterations = 1000,
                                                  uint64_t seed = 0x545853494DULL);

} // namespace tx::vision
