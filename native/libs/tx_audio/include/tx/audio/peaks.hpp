// spec: NATIVE_STACK §5.4
#pragma once

#include <span>
#include <vector>

namespace tx::audio {

struct PeaksResult {
  std::vector<float> peaks;
  std::vector<float> rms;
  double sfx_peak_offset_sec = 0.0;
};

PeaksResult compute_peaks(std::span<const float> mono, int sample_rate, double points_per_second);

} // namespace tx::audio
