// spec: NATIVE_STACK §5.3 (Breath detection via ZCR + 256-pt radix-2 FFT spectral flatness)
#include "tx/audio/breath.hpp"

#include <algorithm>
#include <cmath>
#include <complex>

#include "tx/audio/fft.hpp"

namespace tx::audio {

BreathFeatures compute_breath_features(std::span<const float> segment, int /*sample_rate*/) {
  BreathFeatures out;
  if (segment.size() < 2) return out;

  // Zero-crossing rate + RMS dB
  size_t zc = 0;
  double sum_sq = 0.0;
  for (size_t i = 0; i < segment.size(); ++i) {
    sum_sq += static_cast<double>(segment[i]) * static_cast<double>(segment[i]);
    if (i > 0 && ((segment[i - 1] >= 0.0f && segment[i] < 0.0f) || (segment[i - 1] < 0.0f && segment[i] >= 0.0f))) {
      ++zc;
    }
  }
  out.zero_crossing_rate = static_cast<double>(zc) / static_cast<double>(segment.size() - 1);
  out.mean_db = 20.0 * std::log10(std::sqrt(sum_sq / static_cast<double>(segment.size())) + 1e-10);

  // 256-point FFT per 16 ms frame (at 16 kHz) for Wiener entropy (spectral flatness)
  constexpr size_t kFftSize = 256;
  constexpr double kPi = 3.14159265358979323846;
  double sf_sum = 0.0;
  size_t sf_frames = 0;
  std::vector<std::complex<double>> buf(kFftSize);

  for (size_t pos = 0; pos + kFftSize <= segment.size(); pos += kFftSize) {
    for (size_t k = 0; k < kFftSize; ++k) {
      const double w = 0.5 * (1.0 - std::cos(2.0 * kPi * static_cast<double>(k) / static_cast<double>(kFftSize - 1)));
      buf[k] = std::complex<double>(static_cast<double>(segment[pos + k]) * w, 0.0);
    }
    fft_radix2(buf);
    double log_sum = 0.0;
    double arith_sum = 0.0;
    const size_t bins = kFftSize / 2;
    for (size_t k = 1; k < bins; ++k) {
      const double mag = std::abs(buf[k]) + 1e-12;
      log_sum += std::log(mag);
      arith_sum += mag;
    }
    const double geom = std::exp(log_sum / static_cast<double>(bins - 1));
    const double arith = arith_sum / static_cast<double>(bins - 1);
    sf_sum += (arith > 0.0) ? (geom / arith) : 0.0;
    ++sf_frames;
  }

  out.spectral_flatness = sf_frames > 0 ? (sf_sum / static_cast<double>(sf_frames)) : 0.0;

  // Logistic confidence from normalised ZCR (>0.15) and spectral flatness (>0.30)
  const double z = 6.0 * (out.zero_crossing_rate - 0.15) + 5.0 * (out.spectral_flatness - 0.30);
  out.confidence = 1.0 / (1.0 + std::exp(-z));
  return out;
}

std::vector<SilenceRange> detect_breaths(std::span<const float> pcm_mono,
                                         int sample_rate,
                                         const std::vector<float>& envelope_db,
                                         int hop_ms,
                                         double threshold_db,
                                         int breath_min_ms,
                                         int breath_max_ms,
                                         std::span<const float> vad_probs,
                                         int vad_hop_ms) {
  std::vector<SilenceRange> out;
  if (envelope_db.empty() || sample_rate <= 0 || hop_ms <= 0) return out;

  const size_t hop_samples = static_cast<size_t>(sample_rate * hop_ms / 1000);
  const double max_breath_db = threshold_db + 20.0;
  const int safe_vad_hop = std::max(1, vad_hop_ms);

  auto is_candidate = [&](size_t f) -> bool {
    const double db = static_cast<double>(envelope_db[f]);
    if (db < threshold_db || db > max_breath_db) return false;
    if (!vad_probs.empty()) {
      const size_t vad_idx = (f * static_cast<size_t>(hop_ms)) / static_cast<size_t>(safe_vad_hop);
      const float p = vad_probs[std::min(vad_idx, vad_probs.size() - 1)];
      if (p >= 0.2f) return false;
    }
    return true;
  };

  size_t i = 0;
  while (i < envelope_db.size()) {
    if (!is_candidate(i)) {
      ++i;
      continue;
    }
    const size_t start = i;
    while (i < envelope_db.size() && is_candidate(i)) ++i;
    const size_t end = i;
    const int dur_ms = static_cast<int>((end - start) * static_cast<size_t>(hop_ms));
    if (dur_ms < breath_min_ms || dur_ms > breath_max_ms) continue;

    const size_t s0 = std::min(pcm_mono.size(), start * hop_samples);
    const size_t s1 = std::min(pcm_mono.size(), end * hop_samples);
    if (s1 <= s0 + 256) continue;

    const auto feat = compute_breath_features(pcm_mono.subspan(s0, s1 - s0), sample_rate);
    if (feat.zero_crossing_rate > 0.15 && feat.spectral_flatness > 0.30) {
      SilenceRange r;
      r.start_sec = static_cast<double>(start * static_cast<size_t>(hop_ms)) / 1000.0;
      r.end_sec = static_cast<double>(end * static_cast<size_t>(hop_ms)) / 1000.0;
      r.kind = "breath";
      r.mean_db = feat.mean_db;
      r.confidence = feat.confidence;
      out.push_back(std::move(r));
    }
  }
  return out;
}

} // namespace tx::audio
