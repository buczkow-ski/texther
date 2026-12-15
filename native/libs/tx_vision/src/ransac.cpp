// spec: NATIVE_STACK §6.3 (Deterministic fixed-seed adaptive RANSAC for homography & similarity)
#include "tx/vision/ransac.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace tx::vision {

namespace {

// Deterministic SplitMix64 PRNG so tracking is 100% reproducible across platforms
struct Rng64 {
  uint64_t state;
  explicit Rng64(uint64_t seed) : state(seed) {}
  uint64_t next() noexcept {
    uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
  }
  size_t uniform(size_t bound) noexcept { return static_cast<size_t>(next() % bound); }
};

int adaptive_max_iters(double confidence, int inliers, int total, int sample_size, int current_max) {
  if (inliers <= sample_size || total <= sample_size) return current_max;
  const double w = static_cast<double>(inliers) / static_cast<double>(total);
  const double p_all_inliers = std::pow(w, sample_size);
  if (p_all_inliers >= 1.0 - 1e-12) return 1;
  if (p_all_inliers <= 1e-12) return current_max;
  const double n = std::log(1.0 - confidence) / std::log(1.0 - p_all_inliers);
  return std::min(current_max, std::max(1, static_cast<int>(std::ceil(n))));
}

} // namespace

HomographyRansacResult estimate_homography_ransac(std::span<const Point2f> src,
                                                  std::span<const Point2f> dst,
                                                  double threshold_px,
                                                  int max_iterations,
                                                  uint64_t seed) {
  HomographyRansacResult res;
  const size_t n = src.size();
  if (n < 4 || dst.size() != n) return res;

  Rng64 rng(seed);
  const double thresh_sq = threshold_px * threshold_px;
  int best_inliers = 0;
  Mat3 best_h = mat3_identity();
  std::vector<uint8_t> best_mask(n, 0);
  int limit = max_iterations;

  std::array<Point2f, 4> s4{};
  std::array<Point2f, 4> d4{};

  for (int it = 0; it < limit; ++it) {
    size_t idx[4];
    for (int k = 0; k < 4; ++k) {
      bool dup = true;
      for (int tries = 0; tries < 20 && dup; ++tries) {
        idx[k] = rng.uniform(n);
        dup = false;
        for (int j = 0; j < k; ++j) {
          if (idx[j] == idx[k]) dup = true;
        }
      }
      s4[static_cast<size_t>(k)] = src[idx[k]];
      d4[static_cast<size_t>(k)] = dst[idx[k]];
    }

    auto h_opt = solve_homography_dlt(s4, d4);
    if (!h_opt) continue;

    int count = 0;
    std::vector<uint8_t> mask(n, 0);
    for (size_t i = 0; i < n; ++i) {
      const auto proj = apply_homography(*h_opt, src[i]);
      const double dx = proj.x - dst[i].x;
      const double dy = proj.y - dst[i].y;
      if (dx * dx + dy * dy <= thresh_sq) {
        mask[i] = 1;
        ++count;
      }
    }

    if (count > best_inliers) {
      best_inliers = count;
      best_h = *h_opt;
      best_mask = std::move(mask);
      limit = adaptive_max_iters(0.995, best_inliers, static_cast<int>(n), 4, max_iterations);
    }
  }

  if (best_inliers < 4) return res;

  // Refit with normalised DLT on all inliers + 5 Levenberg-Marquardt iterations (NATIVE_STACK §6.3)
  std::vector<Point2f> in_s, in_d;
  in_s.reserve(static_cast<size_t>(best_inliers));
  in_d.reserve(static_cast<size_t>(best_inliers));
  for (size_t i = 0; i < n; ++i) {
    if (best_mask[i]) {
      in_s.push_back(src[i]);
      in_d.push_back(dst[i]);
    }
  }

  if (auto refit = solve_homography_dlt(in_s, in_d)) {
    best_h = refine_homography_lm(*refit, in_s, in_d, 5);
  } else {
    best_h = refine_homography_lm(best_h, in_s, in_d, 5);
  }

  res.h = best_h;
  res.inliers = std::move(best_mask);
  res.inlier_count = best_inliers;
  res.ok = true;
  return res;
}

SimilarityRansacResult estimate_similarity_ransac(std::span<const Point2f> src,
                                                  std::span<const Point2f> dst,
                                                  double threshold_px,
                                                  int max_iterations,
                                                  uint64_t seed) {
  SimilarityRansacResult res;
  const size_t n = src.size();
  if (n < 2 || dst.size() != n) return res;

  Rng64 rng(seed);
  const double thresh_sq = threshold_px * threshold_px;
  int best_inliers = 0;
  Similarity2D best_sim{};
  std::vector<uint8_t> best_mask(n, 0);
  int limit = max_iterations;

  std::array<Point2f, 2> s2{};
  std::array<Point2f, 2> d2{};

  for (int it = 0; it < limit; ++it) {
    const size_t i0 = rng.uniform(n);
    size_t i1 = rng.uniform(n);
    if (i1 == i0) i1 = (i0 + 1) % n;
    s2[0] = src[i0];
    s2[1] = src[i1];
    d2[0] = dst[i0];
    d2[1] = dst[i1];

    auto sim_opt = solve_similarity_umeyama(s2, d2);
    if (!sim_opt) continue;

    int count = 0;
    std::vector<uint8_t> mask(n, 0);
    for (size_t i = 0; i < n; ++i) {
      const auto proj = apply_similarity(*sim_opt, src[i]);
      const double dx = proj.x - dst[i].x;
      const double dy = proj.y - dst[i].y;
      if (dx * dx + dy * dy <= thresh_sq) {
        mask[i] = 1;
        ++count;
      }
    }

    if (count > best_inliers) {
      best_inliers = count;
      best_sim = *sim_opt;
      best_mask = std::move(mask);
      limit = adaptive_max_iters(0.995, best_inliers, static_cast<int>(n), 2, max_iterations);
    }
  }

  if (best_inliers < 2) return res;

  std::vector<Point2f> in_s, in_d;
  for (size_t i = 0; i < n; ++i) {
    if (best_mask[i]) {
      in_s.push_back(src[i]);
      in_d.push_back(dst[i]);
    }
  }
  if (auto refit = solve_similarity_umeyama(in_s, in_d)) best_sim = *refit;

  res.sim = best_sim;
  res.inliers = std::move(best_mask);
  res.inlier_count = best_inliers;
  res.ok = true;
  return res;
}

} // namespace tx::vision
