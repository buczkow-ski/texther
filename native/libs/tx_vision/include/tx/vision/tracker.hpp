// spec: NATIVE_STACK §6.3, §6.5, ARCHITECTURE §4.5
#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <vector>

#include "tx/vision/homography.hpp"
#include "tx/vision/image.hpp"
#include "tx/vision/pyramid.hpp"
#include "tx/vision/similarity.hpp"

namespace tx::vision {

enum class TrackMode {
  Point,
  Planar,
  Stabilize,
};

struct TrackerParams {
  int max_features = 200;
  int win_size = 21;
  int pyramid_levels = 4;
  float fb_error_px = 1.0f;
  float ransac_px = 2.0f;
  int analysis_width = 960;
};

struct TrackConfig {
  TrackMode mode = TrackMode::Point;
  Rectf roi_norm{0.4f, 0.4f, 0.2f, 0.2f}; // normalized 0..1
  std::array<Point2f, 4> quad_norm{{{0.3f, 0.3f}, {0.7f, 0.3f}, {0.7f, 0.7f}, {0.3f, 0.7f}}};
  TrackerParams params;
};

struct TrackFrameOutput {
  int64_t frame = 0;
  double time_sec = 0.0;
  bool ok = true;
  float confidence = 1.0f;
  std::optional<Point2f> point_norm;
  std::optional<std::array<Point2f, 4>> quad_norm;
  std::optional<Similarity2D> similarity;
  std::optional<Mat3> homography_norm;
};

class Tracker {
public:
  explicit Tracker(TrackConfig cfg);

  TrackFrameOutput init_frame(const Gray32f& luma, int64_t frame_idx, double time_sec);
  TrackFrameOutput step_frame(const Gray32f& luma, int64_t frame_idx, double time_sec);

  [[nodiscard]] bool lost() const noexcept { return lost_; }
  [[nodiscard]] std::optional<int64_t> lost_at_frame() const noexcept { return lost_at_frame_; }

private:
  Gray32f preprocess(const Gray32f& luma) const;
  void redetect_features(const Gray32f& img);
  void drift_correct(const Gray32f& curr_img);

  TrackConfig cfg_;
  int work_w_ = 0;
  int work_h_ = 0;
  ImagePyramid prev_pyr_;
  Gray32f ref_img_;
  std::vector<Point2f> features_;
  size_t initial_feature_count_ = 0;

  Point2f current_pt_px_{};
  std::array<Point2f, 4> ref_quad_px_{};
  std::array<Point2f, 4> current_quad_px_{};
  Mat3 acc_h_px_ = mat3_identity();
  Similarity2D acc_sim_{};

  int frames_since_ref_ = 0;
  int low_conf_streak_ = 0;
  bool lost_ = false;
  std::optional<int64_t> lost_at_frame_;
};

} // namespace tx::vision
