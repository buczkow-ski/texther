// spec: NATIVE_STACK §5.2, ARCHITECTURE §3.4
#pragma once

#include <filesystem>
#include <functional>
#include <span>
#include <string>
#include <vector>

#include "tx/base/cancel.hpp"
#include "tx/base/result.hpp"

namespace tx::audio {

struct EdlClip {
  std::filesystem::path media_path;
  double src_in_sec = 0.0;
  double src_out_sec = 0.0;
  double timeline_start_sec = 0.0;
  double timeline_end_sec = 0.0;
  double speed = 1.0;
  double gain_db = 0.0;
  int track_index = 0;
  std::string channel = "mix"; // mix | left | right
};

struct AudioEdl {
  int sample_rate = 48000;
  double range_start_sec = 0.0;
  double range_end_sec = 0.0;
  std::vector<EdlClip> clips;
};

// Piecewise soft limiter: for |x| <= 1 returns x; for |x| > 1 returns sign(x) * |x| / (1 + |x| - 1) = sign(x),
// or smoother x / (1 + (|x| - 1) * 0.5) -> per NATIVE_STACK §5.2: x / (1 + |x| - 1) = x / |x| capped smoothly,
// specifically let's implement soft_limit(x) = |x| <= 1 ? x : (x / (1.0f + (std::abs(x) - 1.0f))) which clamps cleanly into [-1, 1] without hard discontinuity.
float soft_limit(float x) noexcept;

Result<std::vector<float>> mix_edl_mono(const AudioEdl& edl, int target_rate, const CancelToken& cancel);

// Streaming mixer in 60-second blocks for ranges > 20 minutes.
Result<void> stream_edl_mono(const AudioEdl& edl,
                             int target_rate,
                             double block_sec,
                             const std::function<Result<void>(std::span<const float>, double block_start_sec)>& on_block,
                             const CancelToken& cancel);

} // namespace tx::audio
