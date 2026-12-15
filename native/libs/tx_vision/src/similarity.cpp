// spec: NATIVE_STACK §6.3 (4-DOF Umeyama similarity transform)
#include "tx/vision/similarity.hpp"

#include <cmath>

namespace tx::vision {

Point2f apply_similarity(const Similarity2D& s, Point2f p) {
  const double c = s.scale * std::cos(s.rot);
  const double sn = s.scale * std::sin(s.rot);
  return Point2f{
      static_cast<float>(c * p.x - sn * p.y + s.tx),
      static_cast<float>(sn * p.x + c * p.y + s.ty),
  };
}

Similarity2D compose_similarity(const Similarity2D& next, const Similarity2D& prev) {
  const double c = next.scale * std::cos(next.rot);
  const double sn = next.scale * std::sin(next.rot);
  Similarity2D out;
  out.scale = next.scale * prev.scale;
  out.rot = next.rot + prev.rot;
  out.tx = c * prev.tx - sn * prev.ty + next.tx;
  out.ty = sn * prev.tx + c * prev.ty + next.ty;
  return out;
}

std::optional<Similarity2D> solve_similarity_umeyama(std::span<const Point2f> src, std::span<const Point2f> dst) {
  if (src.size() < 2 || src.size() != dst.size()) return std::nullopt;
  const double n = static_cast<double>(src.size());
  double sx = 0.0, sy = 0.0, dx = 0.0, dy = 0.0;
  for (size_t i = 0; i < src.size(); ++i) {
    sx += src[i].x;
    sy += src[i].y;
    dx += dst[i].x;
    dy += dst[i].y;
  }
  sx /= n;
  sy /= n;
  dx /= n;
  dy /= n;

  // Closed-form 2D Umeyama: minimize sum || s*R*(p - ms) - (q - md) ||^2
  // Let a = s*cos(theta), b = s*sin(theta)
  double denom = 0.0;
  double num_a = 0.0;
  double num_b = 0.0;
  for (size_t i = 0; i < src.size(); ++i) {
    const double px = src[i].x - sx;
    const double py = src[i].y - sy;
    const double qx = dst[i].x - dx;
    const double qy = dst[i].y - dy;
    denom += px * px + py * py;
    num_a += px * qx + py * qy;
    num_b += px * qy - py * qx;
  }
  if (denom < 1e-10) return std::nullopt;

  const double a = num_a / denom;
  const double b = num_b / denom;
  Similarity2D out;
  out.scale = std::hypot(a, b);
  out.rot = std::atan2(b, a);
  out.tx = dx - (a * sx - b * sy);
  out.ty = dy - (b * sx + a * sy);
  return out;
}

} // namespace tx::vision
