// spec: NATIVE_STACK §6.2, §6.3, §6.5 (Point, Planar, Stabilize tracker with drift correction)
#include "tx/vision/tracker.hpp"

#include <algorithm>
#include <cmath>

#include "tx/vision/blur.hpp"
#include "tx/vision/features.hpp"
#include "tx/vision/klt.hpp"
#include "tx/vision/ransac.hpp"
#include "tx/vision/resize.hpp"

namespace tx::vision {

namespace {

float median_of(std::vector<float>& v) {
  if (v.empty()) return 0.0f;
  const size_t mid = v.size() / 2;
  std::nth_element(v.begin(), v.begin() + static_cast<std::ptrdiff_t>(mid), v.end());
  return v[mid];
}

Mat3 normalize_homography(const Mat3& h_px, int w, int h) {
  const double dw = static_cast<double>(std::max(1, w));
  const double dh = static_cast<double>(std::max(1, h));
  const Mat3 s_to_px{dw, 0.0, 0.0, 0.0, dh, 0.0, 0.0, 0.0, 1.0};
  const Mat3 px_to_n{1.0 / dw, 0.0, 0.0, 0.0, 1.0 / dh, 0.0, 0.0, 0.0, 1.0};
  Mat3 hn = mat3_mul(px_to_n, mat3_mul(h_px, s_to_px));
  if (std::abs(hn[8]) > 1e-12) {
    const double inv = 1.0 / hn[8];
    for (double& x : hn) x *= inv;
  }
  return hn;
}

bool is_valid_convex_quad(const std::array<Point2f, 4>& q) {
  double sign = 0.0;
  for (size_t i = 0; i < 4; ++i) {
    const auto& a = q[i];
    const auto& b = q[(i + 1) % 4];
    const auto& c = q[(i + 2) % 4];
    if (!std::isfinite(a.x) || !std::isfinite(a.y)) return false;
    const double cross = static_cast<double>(b.x - a.x) * static_cast<double>(c.y - b.y) -
                         static_cast<double>(b.y - a.y) * static_cast<double>(c.x - b.x);
    if (std::abs(cross) < 1e-3) return false;
    if (sign == 0.0) {
      sign = cross;
    } else if ((cross > 0.0) != (sign > 0.0)) {
      return false;
    }
  }
  return true;
}

double mat3_det(const Mat3& m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) -
         m[1] * (m[3] * m[8] - m[5] * m[6]) +
         m[2] * (m[3] * m[7] - m[4] * m[6]);
}

} // namespace

Tracker::Tracker(TrackConfig cfg) : cfg_(std::move(cfg)) {}

Gray32f Tracker::preprocess(const Gray32f& luma) const {
  Gray32f resized = resize_to_width(luma, cfg_.params.analysis_width);
  return gaussian_blur(resized, 0.8f);
}

void Tracker::redetect_features(const Gray32f& img) {
  FeatureOptions fopts;
  fopts.max_features = cfg_.params.max_features;
  fopts.quality_level = 0.01f;
  fopts.min_distance_px = 7.0f;

  if (cfg_.mode == TrackMode::Planar) {
    const auto shrunk = shrink_quad(current_quad_px_, 0.05f);
    features_ = detect_shi_tomasi_quad(img, shrunk, fopts);
  } else if (cfg_.mode == TrackMode::Point) {
    const float bw = cfg_.roi_norm.w * static_cast<float>(work_w_);
    const float bh = cfg_.roi_norm.h * static_cast<float>(work_h_);
    const Rectf box{current_pt_px_.x - bw * 0.5f, current_pt_px_.y - bh * 0.5f, bw, bh};
    features_ = detect_shi_tomasi(img, box, fopts);
  } else {
    const Rectf full{cfg_.roi_norm.x * static_cast<float>(work_w_),
                     cfg_.roi_norm.y * static_cast<float>(work_h_),
                     cfg_.roi_norm.w * static_cast<float>(work_w_),
                     cfg_.roi_norm.h * static_cast<float>(work_h_)};
    features_ = detect_shi_tomasi(img, full, fopts);
  }
}

void Tracker::drift_correct(const Gray32f& curr_img) {
  if (cfg_.mode != TrackMode::Planar || ref_img_.empty() || work_w_ <= 0 || work_h_ <= 0) return;
  auto h_inv = mat3_invert(acc_h_px_);
  if (!h_inv) return;

  // Warp only the padded bounding box of current_quad_px_ instead of the full frame
  float min_x = current_quad_px_[0].x, max_x = current_quad_px_[0].x;
  float min_y = current_quad_px_[0].y, max_y = current_quad_px_[0].y;
  for (size_t i = 1; i < 4; ++i) {
    min_x = std::min(min_x, current_quad_px_[i].x);
    max_x = std::max(max_x, current_quad_px_[i].x);
    min_y = std::min(min_y, current_quad_px_[i].y);
    max_y = std::max(max_y, current_quad_px_[i].y);
  }
  const int pad = 24;
  const int x0 = std::clamp(static_cast<int>(std::floor(min_x)) - pad, 0, work_w_ - 1);
  const int x1 = std::clamp(static_cast<int>(std::ceil(max_x)) + pad, 0, work_w_ - 1);
  const int y0 = std::clamp(static_cast<int>(std::floor(min_y)) - pad, 0, work_h_ - 1);
  const int y1 = std::clamp(static_cast<int>(std::ceil(max_y)) + pad, 0, work_h_ - 1);

  Gray32f warped(work_w_, work_h_, 0.0f);
  for (int y = y0; y <= y1; ++y) {
    for (int x = x0; x <= x1; ++x) {
      const Point2f rp = apply_homography(*h_inv, Point2f{static_cast<float>(x), static_cast<float>(y)});
      warped.at(x, y) = ref_img_.sample_bilinear(rp.x, rp.y);
    }
  }

  std::vector<Point2f> grid_pts;
  grid_pts.reserve(16);
  for (int gy = 0; gy < 4; ++gy) {
    const float v = (static_cast<float>(gy) + 0.5f) / 4.0f;
    for (int gx = 0; gx < 4; ++gx) {
      const float u = (static_cast<float>(gx) + 0.5f) / 4.0f;
      // Bilinear interpolation inside current_quad_px_
      const float tx = (1 - u) * (1 - v) * current_quad_px_[0].x + u * (1 - v) * current_quad_px_[1].x +
                       u * v * current_quad_px_[2].x + (1 - u) * v * current_quad_px_[3].x;
      const float ty = (1 - u) * (1 - v) * current_quad_px_[0].y + u * (1 - v) * current_quad_px_[1].y +
                       u * v * current_quad_px_[2].y + (1 - u) * v * current_quad_px_[3].y;
      grid_pts.push_back(Point2f{tx, ty});
    }
  }

  const auto w_pyr = build_pyramid(warped, std::min(2, cfg_.params.pyramid_levels));
  const auto c_pyr = build_pyramid(curr_img, std::min(2, cfg_.params.pyramid_levels));
  KltOptions kopts;
  kopts.win_size = 15;
  kopts.fb_error_px = cfg_.params.fb_error_px;
  kopts.min_ncc = 0.8f;

  const auto tracked = track_points_klt(w_pyr, c_pyr, grid_pts, kopts);
  std::vector<Point2f> s_pts, d_pts;
  for (size_t i = 0; i < grid_pts.size(); ++i) {
    if (tracked[i].ok) {
      const float dx = tracked[i].pt.x - grid_pts[i].x;
      const float dy = tracked[i].pt.y - grid_pts[i].y;
      if (dx * dx + dy * dy <= 9.0f) { // reject large jumps (> 3 px)
        s_pts.push_back(grid_pts[i]);
        d_pts.push_back(tracked[i].pt);
      }
    }
  }

  if (s_pts.size() >= 8) {
    auto corr = estimate_homography_ransac(s_pts, d_pts, 1.5, 200);
    if (corr.ok && corr.inlier_count >= 6) {
      const Mat3 candidate_h = mat3_mul(corr.h, acc_h_px_);
      std::array<Point2f, 4> candidate_q{};
      for (size_t i = 0; i < 4; ++i) {
        candidate_q[i] = apply_homography(candidate_h, ref_quad_px_[i]);
      }
      if (std::abs(mat3_det(candidate_h)) > 1e-6 && is_valid_convex_quad(candidate_q)) {
        acc_h_px_ = candidate_h;
        current_quad_px_ = candidate_q;
      }
    }
  }
}

TrackFrameOutput Tracker::init_frame(const Gray32f& luma, int64_t frame_idx, double time_sec) {
  Gray32f img = preprocess(luma);
  work_w_ = img.width;
  work_h_ = img.height;
  if (work_w_ <= 0 || work_h_ <= 0) {
    lost_ = true;
    lost_at_frame_ = frame_idx;
    TrackFrameOutput out;
    out.frame = frame_idx;
    out.time_sec = time_sec;
    out.ok = false;
    out.confidence = 0.0f;
    return out;
  }
  ref_img_ = img;
  prev_pyr_ = build_pyramid(img, cfg_.params.pyramid_levels);
  acc_h_px_ = mat3_identity();
  acc_sim_ = Similarity2D{};
  frames_since_ref_ = 0;
  low_conf_streak_ = 0;
  lost_ = false;
  lost_at_frame_.reset();

  current_pt_px_ = Point2f{
      (cfg_.roi_norm.x + cfg_.roi_norm.w * 0.5f) * static_cast<float>(work_w_),
      (cfg_.roi_norm.y + cfg_.roi_norm.h * 0.5f) * static_cast<float>(work_h_),
  };
  for (size_t i = 0; i < 4; ++i) {
    ref_quad_px_[i] = Point2f{cfg_.quad_norm[i].x * static_cast<float>(work_w_),
                              cfg_.quad_norm[i].y * static_cast<float>(work_h_)};
    current_quad_px_[i] = ref_quad_px_[i];
  }

  redetect_features(img);
  initial_feature_count_ = features_.size();

  TrackFrameOutput out;
  out.frame = frame_idx;
  out.time_sec = time_sec;
  out.ok = true;
  out.confidence = 1.0f;
  if (cfg_.mode == TrackMode::Point) {
    out.point_norm = Point2f{current_pt_px_.x / static_cast<float>(work_w_),
                             current_pt_px_.y / static_cast<float>(work_h_)};
  } else if (cfg_.mode == TrackMode::Planar) {
    out.quad_norm = cfg_.quad_norm;
    out.homography_norm = mat3_identity();
  } else {
    out.similarity = acc_sim_;
  }
  return out;
}

TrackFrameOutput Tracker::step_frame(const Gray32f& luma, int64_t frame_idx, double time_sec) {
  TrackFrameOutput out;
  out.frame = frame_idx;
  out.time_sec = time_sec;

  if (lost_ || work_w_ <= 0 || work_h_ <= 0) {
    out.ok = false;
    out.confidence = 0.0f;
    return out;
  }

  Gray32f img = preprocess(luma);
  ImagePyramid curr_pyr = build_pyramid(img, cfg_.params.pyramid_levels);

  KltOptions kopts;
  kopts.win_size = cfg_.params.win_size;
  kopts.fb_error_px = cfg_.params.fb_error_px;
  kopts.min_ncc = 0.8f;

  const auto tracked = track_points_klt(prev_pyr_, curr_pyr, features_, kopts);
  std::vector<Point2f> good_prev, good_curr;
  good_prev.reserve(features_.size());
  good_curr.reserve(features_.size());
  float ncc_sum = 0.0f;
  for (size_t i = 0; i < features_.size(); ++i) {
    if (tracked[i].ok) {
      good_prev.push_back(features_[i]);
      good_curr.push_back(tracked[i].pt);
      ncc_sum += tracked[i].ncc;
    }
  }

  const float inlier_ratio =
      features_.empty() ? 0.0f : static_cast<float>(good_curr.size()) / static_cast<float>(features_.size());
  const float mean_ncc = good_curr.empty() ? 0.0f : (ncc_sum / static_cast<float>(good_curr.size()));

  bool frame_good = true;
  float conf = inlier_ratio * mean_ncc;

  if (cfg_.mode == TrackMode::Point) {
    auto direct = track_point_klt(prev_pyr_, curr_pyr, current_pt_px_, current_pt_px_, kopts);
    Point2f pred = current_pt_px_;
    if (!good_curr.empty()) {
      std::vector<float> dxs, dys;
      dxs.reserve(good_curr.size());
      dys.reserve(good_curr.size());
      for (size_t i = 0; i < good_curr.size(); ++i) {
        dxs.push_back(good_curr[i].x - good_prev[i].x);
        dys.push_back(good_curr[i].y - good_prev[i].y);
      }
      pred.x += median_of(dxs);
      pred.y += median_of(dys);
    }

    if (direct.ok) {
      const float agree = std::hypot(direct.pt.x - pred.x, direct.pt.y - pred.y);
      if (!good_curr.empty() && agree > 2.0f) {
        auto rerun = track_point_klt(prev_pyr_, curr_pyr, current_pt_px_, pred, kopts);
        current_pt_px_ = rerun.ok ? rerun.pt : pred;
        conf = inlier_ratio * (rerun.ok ? rerun.ncc : mean_ncc);
      } else {
        current_pt_px_ = direct.pt;
        conf = std::max(inlier_ratio, 0.5f) * direct.ncc;
      }
    } else if (!good_curr.empty()) {
      current_pt_px_ = pred;
      conf = inlier_ratio * mean_ncc;
    } else {
      frame_good = false;
      conf = 0.0f;
    }

    out.point_norm = Point2f{current_pt_px_.x / static_cast<float>(work_w_),
                             current_pt_px_.y / static_cast<float>(work_h_)};
    features_ = good_curr;
    if (features_.size() * 2 < initial_feature_count_ || features_.size() < 8) {
      redetect_features(img);
    }
  } else if (cfg_.mode == TrackMode::Planar) {
    auto r = estimate_homography_ransac(good_prev, good_curr, cfg_.params.ransac_px);
    if (!r.ok || r.inlier_count < 6) {
      frame_good = false;
      conf = 0.0f;
    } else {
      const Mat3 candidate_h = mat3_mul(r.h, acc_h_px_);
      std::array<Point2f, 4> candidate_q{};
      for (size_t i = 0; i < 4; ++i) {
        candidate_q[i] = apply_homography(candidate_h, ref_quad_px_[i]);
      }
      if (std::abs(mat3_det(candidate_h)) <= 1e-6 || !is_valid_convex_quad(candidate_q)) {
        frame_good = false;
        conf = 0.0f;
      } else {
        acc_h_px_ = candidate_h;
        current_quad_px_ = candidate_q;
        ++frames_since_ref_;
        if (frames_since_ref_ % 10 == 0) {
          drift_correct(img);
        }
        conf = (static_cast<float>(r.inlier_count) / static_cast<float>(std::max<size_t>(1, features_.size()))) * mean_ncc;

        std::vector<Point2f> next_feats;
        for (size_t i = 0; i < good_curr.size(); ++i) {
          if (r.inliers[i]) next_feats.push_back(good_curr[i]);
        }
        features_ = std::move(next_feats);
        if (features_.size() * 2 < initial_feature_count_) {
          redetect_features(img);
        }
      }
    }

    std::array<Point2f, 4> qn{};
    for (size_t i = 0; i < 4; ++i) {
      qn[i] = Point2f{current_quad_px_[i].x / static_cast<float>(work_w_),
                      current_quad_px_[i].y / static_cast<float>(work_h_)};
    }
    out.quad_norm = qn;
    out.homography_norm = normalize_homography(acc_h_px_, work_w_, work_h_);
  } else {
    auto r = estimate_similarity_ransac(good_prev, good_curr, cfg_.params.ransac_px);
    if (!r.ok || r.inlier_count < 6) {
      frame_good = false;
      conf = 0.0f;
    } else {
      acc_sim_ = compose_similarity(r.sim, acc_sim_);
      conf = (static_cast<float>(r.inlier_count) / static_cast<float>(std::max<size_t>(1, features_.size()))) * mean_ncc;
      std::vector<Point2f> next_feats;
      for (size_t i = 0; i < good_curr.size(); ++i) {
        if (r.inliers[i]) next_feats.push_back(good_curr[i]);
      }
      features_ = std::move(next_feats);
      if (features_.size() * 2 < initial_feature_count_) {
        redetect_features(img);
      }
    }
    Similarity2D norm_sim = acc_sim_;
    norm_sim.tx /= static_cast<double>(std::max(1, work_w_));
    norm_sim.ty /= static_cast<double>(std::max(1, work_h_));
    out.similarity = norm_sim;
  }

  if (!frame_good || conf < 0.2f) {
    ++low_conf_streak_;
    if (low_conf_streak_ >= 3) {
      lost_ = true;
      lost_at_frame_ = frame_idx;
      out.ok = false;
    } else {
      out.ok = frame_good;
    }
  } else {
    low_conf_streak_ = 0;
    out.ok = true;
  }
  out.confidence = std::clamp(conf, 0.0f, 1.0f);
  prev_pyr_ = std::move(curr_pyr);
  return out;
}

} // namespace tx::vision
