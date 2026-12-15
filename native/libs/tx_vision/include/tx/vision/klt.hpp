// spec: NATIVE_STACK §6.3 (Pyramidal Lucas-Kanade with FB + NCC validation)
#pragma once

#include <span>
#include <vector>

#include "tx/vision/pyramid.hpp"

namespace tx::vision {

struct KltOptions {
  int win_size = 21;
  int max_iterations = 30;
  float epsilon = 0.01f;
  float min_eigenvalue = 1e-4f;
  float fb_error_px = 1.0f;
  float min_ncc = 0.8f;
  bool check_fb = true;
  bool check_ncc = true;
};

struct KltTrackResult {
  Point2f pt;
  bool ok = false;
  float fb_error = 0.0f;
  float ncc = 0.0f;
};

float patch_ncc_11x11(const Gray32f& a, Point2f pa, const Gray32f& b, Point2f pb);

KltTrackResult track_point_klt(const ImagePyramid& prev,
                               const ImagePyramid& curr,
                               Point2f prev_pt,
                               Point2f initial_guess,
                               const KltOptions& opts = {});

std::vector<KltTrackResult> track_points_klt(const ImagePyramid& prev,
                                             const ImagePyramid& curr,
                                             std::span<const Point2f> prev_pts,
                                             const KltOptions& opts = {});

} // namespace tx::vision
