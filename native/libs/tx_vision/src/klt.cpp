// spec: NATIVE_STACK §6.3 (Pyramidal Lucas-Kanade with FB error + 11x11 NCC validation)
#include "tx/vision/klt.hpp"

#include <algorithm>
#include <cmath>

namespace tx::vision {

namespace {

bool track_single_direction(const ImagePyramid& prev,
                            const ImagePyramid& curr,
                            Point2f prev_pt,
                            Point2f& curr_pt,
                            const KltOptions& opts) {
  const int num_levels = static_cast<int>(std::min(prev.levels.size(), curr.levels.size()));
  if (num_levels <= 0) return false;
  const int half = std::max(2, opts.win_size / 2);

  const float top_scale = std::ldexp(1.0f, -(num_levels - 1));
  Point2f g{curr_pt.x * top_scale, curr_pt.y * top_scale};

  for (int lvl = num_levels - 1; lvl >= 0; --lvl) {
    const auto& p_lvl = prev.levels[static_cast<size_t>(lvl)];
    const auto& c_lvl = curr.levels[static_cast<size_t>(lvl)];
    const float scale = std::ldexp(1.0f, -lvl);
    const Point2f u{prev_pt.x * scale, prev_pt.y * scale};

    if (u.x < static_cast<float>(half) || u.y < static_cast<float>(half) ||
        u.x >= static_cast<float>(p_lvl.img.width - half - 1) ||
        u.y >= static_cast<float>(p_lvl.img.height - half - 1)) {
      if (lvl == 0) return false;
      g.x *= 2.0f;
      g.y *= 2.0f;
      continue;
    }

    // Precompute spatial gradient matrix G over window in prev
    double gxx = 0.0, gyy = 0.0, gxy = 0.0;
    const int win_n = (2 * half + 1) * (2 * half + 1);
    std::vector<float> patch_i(static_cast<size_t>(win_n));
    std::vector<float> patch_gx(static_cast<size_t>(win_n));
    std::vector<float> patch_gy(static_cast<size_t>(win_n));

    size_t idx = 0;
    for (int dy = -half; dy <= half; ++dy) {
      for (int dx = -half; dx <= half; ++dx) {
        const float px = u.x + static_cast<float>(dx);
        const float py = u.y + static_cast<float>(dy);
        const float iv = p_lvl.img.sample_bilinear(px, py);
        const float ix = p_lvl.gx.sample_bilinear(px, py);
        const float iy = p_lvl.gy.sample_bilinear(px, py);
        patch_i[idx] = iv;
        patch_gx[idx] = ix;
        patch_gy[idx] = iy;
        gxx += static_cast<double>(ix) * static_cast<double>(ix);
        gyy += static_cast<double>(iy) * static_cast<double>(iy);
        gxy += static_cast<double>(ix) * static_cast<double>(iy);
        ++idx;
      }
    }

    const double trace = gxx + gyy;
    const double diff = gxx - gyy;
    const double min_eig = 0.5 * (trace - std::sqrt(std::max(0.0, diff * diff + 4.0 * gxy * gxy))) /
                           static_cast<double>(win_n);
    const double det = gxx * gyy - gxy * gxy;
    if (min_eig < static_cast<double>(opts.min_eigenvalue) || std::abs(det) < 1e-12) {
      if (lvl == 0) return false;
      g.x *= 2.0f;
      g.y *= 2.0f;
      continue;
    }

    const double inv_det = 1.0 / det;
    for (int iter = 0; iter < opts.max_iterations; ++iter) {
      double bx = 0.0, by = 0.0;
      idx = 0;
      for (int dy = -half; dy <= half; ++dy) {
        for (int dx = -half; dx <= half; ++dx) {
          const float cx = g.x + static_cast<float>(dx);
          const float cy = g.y + static_cast<float>(dy);
          const double dt = static_cast<double>(patch_i[idx]) - static_cast<double>(c_lvl.img.sample_bilinear(cx, cy));
          bx += dt * static_cast<double>(patch_gx[idx]);
          by += dt * static_cast<double>(patch_gy[idx]);
          ++idx;
        }
      }
      const double step_x = (gyy * bx - gxy * by) * inv_det;
      const double step_y = (-gxy * bx + gxx * by) * inv_det;
      g.x += static_cast<float>(step_x);
      g.y += static_cast<float>(step_y);
      if (g.x < 1.0f || g.y < 1.0f ||
          g.x >= static_cast<float>(c_lvl.img.width - 2) ||
          g.y >= static_cast<float>(c_lvl.img.height - 2)) {
        return false;
      }
      if (step_x * step_x + step_y * step_y < static_cast<double>(opts.epsilon) * static_cast<double>(opts.epsilon)) {
        break;
      }
    }

    if (lvl > 0) {
      g.x *= 2.0f;
      g.y *= 2.0f;
    }
  }

  curr_pt = g;
  return true;
}

} // namespace

float patch_ncc_11x11(const Gray32f& a, Point2f pa, const Gray32f& b, Point2f pb) {
  constexpr int kHalf = 5;
  double sa = 0.0, sb = 0.0;
  float va[121], vb[121];
  int idx = 0;
  for (int dy = -kHalf; dy <= kHalf; ++dy) {
    for (int dx = -kHalf; dx <= kHalf; ++dx) {
      const float fa = a.sample_bilinear(pa.x + static_cast<float>(dx), pa.y + static_cast<float>(dy));
      const float fb = b.sample_bilinear(pb.x + static_cast<float>(dx), pb.y + static_cast<float>(dy));
      va[idx] = fa;
      vb[idx] = fb;
      sa += fa;
      sb += fb;
      ++idx;
    }
  }
  const double ma = sa / 121.0;
  const double mb = sb / 121.0;
  double num = 0.0, da = 0.0, db = 0.0;
  for (int i = 0; i < 121; ++i) {
    const double xa = va[i] - ma;
    const double xb = vb[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const double denom = std::sqrt(da * db);
  if (denom < 1e-9) return 0.0f;
  return static_cast<float>(num / denom);
}

KltTrackResult track_point_klt(const ImagePyramid& prev,
                               const ImagePyramid& curr,
                               Point2f prev_pt,
                               Point2f initial_guess,
                               const KltOptions& opts) {
  KltTrackResult out;
  out.pt = initial_guess;
  if (!track_single_direction(prev, curr, prev_pt, out.pt, opts)) {
    out.ok = false;
    return out;
  }

  if (opts.check_fb) {
    Point2f back = prev_pt;
    if (!track_single_direction(curr, prev, out.pt, back, opts)) {
      out.ok = false;
      return out;
    }
    const float dx = back.x - prev_pt.x;
    const float dy = back.y - prev_pt.y;
    out.fb_error = std::sqrt(dx * dx + dy * dy);
    if (out.fb_error > opts.fb_error_px) {
      out.ok = false;
      return out;
    }
  }

  if (opts.check_ncc) {
    out.ncc = patch_ncc_11x11(prev.levels[0].img, prev_pt, curr.levels[0].img, out.pt);
    if (out.ncc < opts.min_ncc) {
      out.ok = false;
      return out;
    }
  } else {
    out.ncc = 1.0f;
  }

  out.ok = true;
  return out;
}

std::vector<KltTrackResult> track_points_klt(const ImagePyramid& prev,
                                             const ImagePyramid& curr,
                                             std::span<const Point2f> prev_pts,
                                             const KltOptions& opts) {
  std::vector<KltTrackResult> results;
  results.reserve(prev_pts.size());
  for (const auto& pt : prev_pts) {
    results.push_back(track_point_klt(prev, curr, pt, pt, opts));
  }
  return results;
}

} // namespace tx::vision
