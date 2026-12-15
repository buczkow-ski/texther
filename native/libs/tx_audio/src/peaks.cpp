// spec: NATIVE_STACK §5.4
#include "tx/audio/peaks.hpp"

#include <algorithm>
#include <cmath>

namespace tx::audio {

PeaksResult compute_peaks(std::span<const float> mono, int sample_rate, double points_per_second) {
  PeaksResult res;
  if (mono.empty() || sample_rate <= 0 || points_per_second <= 0.0) return res;

  const double samples_per_bucket = static_cast<double>(sample_rate) / points_per_second;
  const size_t num_buckets =
      std::max<size_t>(1, static_cast<size_t>(std::ceil(static_cast<double>(mono.size()) / samples_per_bucket)));

  res.peaks.resize(num_buckets, 0.0f);
  res.rms.resize(num_buckets, 0.0f);

  for (size_t b = 0; b < num_buckets; ++b) {
    const size_t i0 = static_cast<size_t>(static_cast<double>(b) * samples_per_bucket);
    const size_t i1 = std::min(mono.size(), static_cast<size_t>(static_cast<double>(b + 1) * samples_per_bucket));
    if (i0 >= i1) continue;
    float peak = 0.0f;
    double sum_sq = 0.0;
    for (size_t i = i0; i < i1; ++i) {
      const float ax = std::abs(mono[i]);
      if (ax > peak) peak = ax;
      sum_sq += static_cast<double>(mono[i]) * static_cast<double>(mono[i]);
    }
    res.peaks[b] = std::min(1.0f, peak);
    res.rms[b] = std::min(1.0f, static_cast<float>(std::sqrt(sum_sq / static_cast<double>(i1 - i0))));
  }

  // Zoom Auto-SFX alignment: argmax of RMS in the first 60% of the SFX
  const size_t search_end = std::max<size_t>(1, static_cast<size_t>(static_cast<double>(num_buckets) * 0.6));
  size_t best_b = 0;
  float best_rms = -1.0f;
  for (size_t b = 0; b < search_end; ++b) {
    if (res.rms[b] > best_rms) {
      best_rms = res.rms[b];
      best_b = b;
    }
  }
  res.sfx_peak_offset_sec = static_cast<double>(best_b) / points_per_second;
  return res;
}

} // namespace tx::audio
