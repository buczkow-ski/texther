// spec: NATIVE_STACK §6.3 (Shi-Tomasi minimum eigenvalue on 5x5 structure tensor + sub-pixel quadratic fit)
#include "tx/vision/features.hpp"

#include <algorithm>
#include <cmath>

#include "tx/vision/blur.hpp"

namespace tx::vision {

bool point_in_quad(Point2f p, const std::array<Point2f, 4>& quad) {
  int pos = 0;
  int neg = 0;
  for (size_t i = 0; i < 4; ++i) {
    const Point2f a = quad[i];
    const Point2f b = quad[(i + 1) % 4];
    const float cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross > 0.0f) ++pos;
    else if (cross < 0.0f) ++neg;
  }
  return pos == 0 || neg == 0;
}

std::array<Point2f, 4> shrink_quad(const std::array<Point2f, 4>& quad, float fraction) {
  Point2f c{0.0f, 0.0f};
  for (const auto& q : quad) {
    c.x += q.x;
    c.y += q.y;
  }
  c.x *= 0.25f;
  c.y *= 0.25f;
  std::array<Point2f, 4> out{};
  for (size_t i = 0; i < 4; ++i) {
    out[i].x = c.x + (quad[i].x - c.x) * (1.0f - fraction);
    out[i].y = c.y + (quad[i].y - c.y) * (1.0f - fraction);
  }
  return out;
}

namespace {

std::vector<Point2f> detect_internal(const Gray32f& img,
                                     const Rectf& bounds,
                                     const std::array<Point2f, 4>* quad_mask,
                                     const FeatureOptions& opts) {
  std::vector<Point2f> out;
  if (img.width < 12 || img.height < 12) return out;

  Gray32f gx, gy;
  scharr_gradients(img, gx, gy);

  const int x0 = std::clamp(static_cast<int>(std::floor(bounds.x)), 4, img.width - 5);
  const int y0 = std::clamp(static_cast<int>(std::floor(bounds.y)), 4, img.height - 5);
  const int x1 = std::clamp(static_cast<int>(std::ceil(bounds.x + bounds.w)), x0, img.width - 4);
  const int y1 = std::clamp(static_cast<int>(std::ceil(bounds.y + bounds.h)), y0, img.height - 4);

  Gray32f response(img.width, img.height, 0.0f);
  float max_resp = 0.0f;

  // 5x5 structure tensor minimum eigenvalue
  for (int y = y0; y < y1; ++y) {
    for (int x = x0; x < x1; ++x) {
      if (quad_mask && !point_in_quad(Point2f{static_cast<float>(x), static_cast<float>(y)}, *quad_mask)) {
        continue;
      }
      float sxx = 0.0f, syy = 0.0f, sxy = 0.0f;
      for (int dy = -2; dy <= 2; ++dy) {
        for (int dx = -2; dx <= 2; ++dx) {
          const float ix = gx.at(x + dx, y + dy);
          const float iy = gy.at(x + dx, y + dy);
          sxx += ix * ix;
          syy += iy * iy;
          sxy += ix * iy;
        }
      }
      const float trace = sxx + syy;
      const float diff = sxx - syy;
      const float disc = std::sqrt(std::max(0.0f, diff * diff + 4.0f * sxy * sxy));
      const float min_eig = 0.5f * (trace - disc);
      response.at(x, y) = min_eig;
      if (min_eig > max_resp) max_resp = min_eig;
    }
  }

  if (max_resp <= 1e-8f) return out;
  const float threshold = max_resp * opts.quality_level;

  struct Candidate {
    float x;
    float y;
    float score;
  };
  std::vector<Candidate> cands;

  for (int y = y0 + 1; y + 1 < y1; ++y) {
    for (int x = x0 + 1; x + 1 < x1; ++x) {
      const float v = response.at(x, y);
      if (v < threshold) continue;
      bool is_max = true;
      for (int dy = -1; dy <= 1 && is_max; ++dy) {
        for (int dx = -1; dx <= 1; ++dx) {
          if (dx == 0 && dy == 0) continue;
          if (response.at(x + dx, y + dy) > v) {
            is_max = false;
            break;
          }
        }
      }
      if (!is_max) continue;

      // Sub-pixel refinement by 1D quadratic fit in x and y
      const float xl = response.at(x - 1, y);
      const float xr = response.at(x + 1, y);
      const float yt = response.at(x, y - 1);
      const float yb = response.at(x, y + 1);
      float sx = static_cast<float>(x);
      float sy = static_cast<float>(y);
      const float dx_den = xl - 2.0f * v + xr;
      if (std::abs(dx_den) > 1e-12f) sx += std::clamp(0.5f * (xl - xr) / dx_den, -0.5f, 0.5f);
      const float dy_den = yt - 2.0f * v + yb;
      if (std::abs(dy_den) > 1e-12f) sy += std::clamp(0.5f * (yt - yb) / dy_den, -0.5f, 0.5f);

      cands.push_back(Candidate{sx, sy, v});
    }
  }

  std::sort(cands.begin(), cands.end(), [](const Candidate& a, const Candidate& b) { return a.score > b.score; });

  const float min_dist_sq = opts.min_distance_px * opts.min_distance_px;
  for (const auto& c : cands) {
    bool too_close = false;
    for (const auto& kept : out) {
      const float dx = c.x - kept.x;
      const float dy = c.y - kept.y;
      if (dx * dx + dy * dy < min_dist_sq) {
        too_close = true;
        break;
      }
    }
    if (!too_close) {
      out.push_back(Point2f{c.x, c.y});
      if (static_cast<int>(out.size()) >= opts.max_features) break;
    }
  }
  return out;
}

} // namespace

std::vector<Point2f> detect_shi_tomasi(const Gray32f& img, const Rectf& roi_px, const FeatureOptions& opts) {
  return detect_internal(img, roi_px, nullptr, opts);
}

std::vector<Point2f> detect_shi_tomasi_quad(const Gray32f& img,
                                            const std::array<Point2f, 4>& quad_px,
                                            const FeatureOptions& opts) {
  float min_x = quad_px[0].x, max_x = quad_px[0].x;
  float min_y = quad_px[0].y, max_y = quad_px[0].y;
  for (const auto& q : quad_px) {
    min_x = std::min(min_x, q.x);
    max_x = std::max(max_x, q.x);
    min_y = std::min(min_y, q.y);
    max_y = std::max(max_y, q.y);
  }
  const Rectf bounds{min_x, min_y, max_x - min_x, max_y - min_y};
  return detect_internal(img, bounds, &quad_px, opts);
}

} // namespace tx::vision
