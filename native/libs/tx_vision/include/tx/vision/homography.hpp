// spec: NATIVE_STACK §6.3 (Normalised DLT + 5-iter Levenberg-Marquardt homography)
#pragma once

#include <array>
#include <optional>
#include <span>

#include "tx/vision/image.hpp"

namespace tx::vision {

using Mat3 = std::array<double, 9>; // row-major 3x3

Mat3 mat3_identity();
Mat3 mat3_mul(const Mat3& a, const Mat3& b);
std::optional<Mat3> mat3_invert(const Mat3& m);
Point2f apply_homography(const Mat3& h, Point2f p);

std::optional<Mat3> solve_homography_dlt(std::span<const Point2f> src, std::span<const Point2f> dst);
Mat3 refine_homography_lm(const Mat3& initial,
                          std::span<const Point2f> src,
                          std::span<const Point2f> dst,
                          int iterations = 5);

} // namespace tx::vision
