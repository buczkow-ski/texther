// spec: NATIVE_STACK §6.3 (Normalised DLT + 5-iteration Levenberg-Marquardt refinement)
#include "tx/vision/homography.hpp"

#include <algorithm>
#include <cmath>
#include <vector>

namespace tx::vision {

namespace {

// Gaussian elimination with partial pivoting for small N x N linear systems
bool solve_linear_system(int n, std::vector<double>& a, std::vector<double>& b, std::vector<double>& x) {
  x.assign(static_cast<size_t>(n), 0.0);
  for (int col = 0; col < n; ++col) {
    int pivot = col;
    double best = std::abs(a[static_cast<size_t>(col * n + col)]);
    for (int row = col + 1; row < n; ++row) {
      const double v = std::abs(a[static_cast<size_t>(row * n + col)]);
      if (v > best) {
        best = v;
        pivot = row;
      }
    }
    if (best < 1e-12) return false;
    if (pivot != col) {
      for (int c = col; c < n; ++c) {
        std::swap(a[static_cast<size_t>(col * n + c)], a[static_cast<size_t>(pivot * n + c)]);
      }
      std::swap(b[static_cast<size_t>(col)], b[static_cast<size_t>(pivot)]);
    }
    const double diag = a[static_cast<size_t>(col * n + col)];
    for (int row = col + 1; row < n; ++row) {
      const double f = a[static_cast<size_t>(row * n + col)] / diag;
      for (int c = col; c < n; ++c) {
        a[static_cast<size_t>(row * n + c)] -= f * a[static_cast<size_t>(col * n + c)];
      }
      b[static_cast<size_t>(row)] -= f * b[static_cast<size_t>(col)];
    }
  }
  for (int row = n - 1; row >= 0; --row) {
    double sum = b[static_cast<size_t>(row)];
    for (int c = row + 1; c < n; ++c) {
      sum -= a[static_cast<size_t>(row * n + c)] * x[static_cast<size_t>(c)];
    }
    x[static_cast<size_t>(row)] = sum / a[static_cast<size_t>(row * n + row)];
  }
  return true;
}

Mat3 compute_norm_transform(std::span<const Point2f> pts, std::vector<Point2f>& out_norm) {
  double mx = 0.0, my = 0.0;
  for (const auto& p : pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= static_cast<double>(pts.size());
  my /= static_cast<double>(pts.size());

  double mean_dist = 0.0;
  for (const auto& p : pts) {
    mean_dist += std::hypot(p.x - mx, p.y - my);
  }
  mean_dist /= static_cast<double>(pts.size());
  const double s = (mean_dist > 1e-9) ? (std::sqrt(2.0) / mean_dist) : 1.0;

  out_norm.resize(pts.size());
  for (size_t i = 0; i < pts.size(); ++i) {
    out_norm[i] = Point2f{static_cast<float>((pts[i].x - mx) * s), static_cast<float>((pts[i].y - my) * s)};
  }
  return Mat3{s, 0.0, -s * mx, 0.0, s, -s * my, 0.0, 0.0, 1.0};
}

} // namespace

Mat3 mat3_identity() {
  return Mat3{1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0};
}

Mat3 mat3_mul(const Mat3& a, const Mat3& b) {
  Mat3 out{};
  for (int r = 0; r < 3; ++r) {
    for (int c = 0; c < 3; ++c) {
      out[static_cast<size_t>(r * 3 + c)] =
          a[static_cast<size_t>(r * 3 + 0)] * b[static_cast<size_t>(0 * 3 + c)] +
          a[static_cast<size_t>(r * 3 + 1)] * b[static_cast<size_t>(1 * 3 + c)] +
          a[static_cast<size_t>(r * 3 + 2)] * b[static_cast<size_t>(2 * 3 + c)];
    }
  }
  return out;
}

std::optional<Mat3> mat3_invert(const Mat3& m) {
  const double c00 = m[4] * m[8] - m[5] * m[7];
  const double c01 = m[5] * m[6] - m[3] * m[8];
  const double c02 = m[3] * m[7] - m[4] * m[6];
  const double det = m[0] * c00 + m[1] * c01 + m[2] * c02;
  if (std::abs(det) < 1e-12) return std::nullopt;
  const double inv = 1.0 / det;
  Mat3 out;
  out[0] = c00 * inv;
  out[1] = (m[2] * m[7] - m[1] * m[8]) * inv;
  out[2] = (m[1] * m[5] - m[2] * m[4]) * inv;
  out[3] = c01 * inv;
  out[4] = (m[0] * m[8] - m[2] * m[6]) * inv;
  out[5] = (m[2] * m[3] - m[0] * m[5]) * inv;
  out[6] = c02 * inv;
  out[7] = (m[1] * m[6] - m[0] * m[7]) * inv;
  out[8] = (m[0] * m[4] - m[1] * m[3]) * inv;
  return out;
}

Point2f apply_homography(const Mat3& h, Point2f p) {
  const double x = h[0] * p.x + h[1] * p.y + h[2];
  const double y = h[3] * p.x + h[4] * p.y + h[5];
  const double w = h[6] * p.x + h[7] * p.y + h[8];
  if (std::abs(w) < 1e-12) return p;
  return Point2f{static_cast<float>(x / w), static_cast<float>(y / w)};
}

std::optional<Mat3> solve_homography_dlt(std::span<const Point2f> src, std::span<const Point2f> dst) {
  if (src.size() < 4 || src.size() != dst.size()) return std::nullopt;

  std::vector<Point2f> ns, nd;
  const Mat3 ts = compute_norm_transform(src, ns);
  const Mat3 td = compute_norm_transform(dst, nd);
  auto td_inv = mat3_invert(td);
  if (!td_inv) return std::nullopt;

  // Normal equations A^T A h = A^T b with h8 = 1
  std::vector<double> ata(64, 0.0);
  std::vector<double> atb(8, 0.0);

  for (size_t i = 0; i < ns.size(); ++i) {
    const double x = ns[i].x, y = ns[i].y;
    const double u = nd[i].x, v = nd[i].y;
    const double row1[8] = {x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y};
    const double row2[8] = {0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y};
    for (int r = 0; r < 8; ++r) {
      atb[static_cast<size_t>(r)] += row1[r] * u + row2[r] * v;
      for (int c = 0; c < 8; ++c) {
        ata[static_cast<size_t>(r * 8 + c)] += row1[r] * row1[c] + row2[r] * row2[c];
      }
    }
  }

  std::vector<double> sol;
  if (!solve_linear_system(8, ata, atb, sol)) return std::nullopt;
  Mat3 hn{sol[0], sol[1], sol[2], sol[3], sol[4], sol[5], sol[6], sol[7], 1.0};
  Mat3 h = mat3_mul(*td_inv, mat3_mul(hn, ts));
  if (std::abs(h[8]) > 1e-12) {
    const double inv = 1.0 / h[8];
    for (double& v : h) v *= inv;
  }
  return h;
}

Mat3 refine_homography_lm(const Mat3& initial,
                          std::span<const Point2f> src,
                          std::span<const Point2f> dst,
                          int iterations) {
  Mat3 h = initial;
  if (src.size() < 4 || src.size() != dst.size()) return h;
  if (std::abs(h[8]) > 1e-12) {
    const double inv = 1.0 / h[8];
    for (double& v : h) v *= inv;
  }

  auto eval_cost = [&](const Mat3& m) -> double {
    double err = 0.0;
    for (size_t i = 0; i < src.size(); ++i) {
      const auto p = apply_homography(m, src[i]);
      const double dx = p.x - dst[i].x;
      const double dy = p.y - dst[i].y;
      err += dx * dx + dy * dy;
    }
    return err;
  };

  double lambda = 1e-3;
  double cur_cost = eval_cost(h);

  for (int it = 0; it < iterations; ++it) {
    std::vector<double> jtj(64, 0.0);
    std::vector<double> jtr(8, 0.0);

    for (size_t i = 0; i < src.size(); ++i) {
      const double x = src[i].x, y = src[i].y;
      const double px = h[0] * x + h[1] * y + h[2];
      const double py = h[3] * x + h[4] * y + h[5];
      const double w = h[6] * x + h[7] * y + h[8];
      if (std::abs(w) < 1e-9) continue;
      const double iw = 1.0 / w;
      const double u = px * iw;
      const double v = py * iw;
      const double rx = u - dst[i].x;
      const double ry = v - dst[i].y;

      const double jx[8] = {x * iw, y * iw, iw, 0.0, 0.0, 0.0, -u * x * iw, -u * y * iw};
      const double jy[8] = {0.0, 0.0, 0.0, x * iw, y * iw, iw, -v * x * iw, -v * y * iw};

      for (int r = 0; r < 8; ++r) {
        jtr[static_cast<size_t>(r)] -= (jx[r] * rx + jy[r] * ry);
        for (int c = 0; c < 8; ++c) {
          jtj[static_cast<size_t>(r * 8 + c)] += jx[r] * jx[c] + jy[r] * jy[c];
        }
      }
    }

    for (int d = 0; d < 8; ++d) {
      jtj[static_cast<size_t>(d * 8 + d)] *= (1.0 + lambda);
      jtj[static_cast<size_t>(d * 8 + d)] += lambda * 1e-6;
    }

    std::vector<double> delta;
    if (!solve_linear_system(8, jtj, jtr, delta)) {
      lambda *= 10.0;
      continue;
    }

    Mat3 cand = h;
    for (int k = 0; k < 8; ++k) cand[static_cast<size_t>(k)] += delta[static_cast<size_t>(k)];
    const double cand_cost = eval_cost(cand);
    if (cand_cost < cur_cost) {
      h = cand;
      cur_cost = cand_cost;
      lambda = std::max(1e-7, lambda * 0.3);
    } else {
      lambda *= 5.0;
    }
  }
  return h;
}

} // namespace tx::vision
