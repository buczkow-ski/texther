// spec: NATIVE_STACK §5.3
#pragma once

#include <span>
#include <vector>

#include "tx/audio/silence.hpp"

namespace tx::audio {

struct BreathFeatures {
  double zero_crossing_rate = 0.0;
  double spectral_flatness = 0.0;
  double mean_db = -100.0;
  double confidence = 0.0;
};

BreathFeatures compute_breath_features(std::span<const float> segment, int sample_rate);

std::vector<SilenceRange> detect_breaths(std::span<const float> pcm_mono,
                                         int sample_rate,
                                         const std::vector<float>& envelope_db,
                                         int hop_ms,
                                         double threshold_db,
                                         int breath_min_ms,
                                         int breath_max_ms,
                                         std::span<const float> vad_probs = {},
                                         int vad_hop_ms = 32);

} // namespace tx::audio
