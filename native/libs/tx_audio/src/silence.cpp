// spec: NATIVE_STACK §5.3 (Pure DSP silence & envelope detection)
#include "tx/audio/silence.hpp"

#include <algorithm>
#include <cmath>

#include "tx/audio/breath.hpp"

namespace tx::audio {

namespace {

double percentile(std::vector<double>& sorted, double p) {
  if (sorted.empty()) return -100.0;
  const double idx = std::clamp(p, 0.0, 1.0) * static_cast<double>(sorted.size() - 1);
  const size_t lo = static_cast<size_t>(std::floor(idx));
  const size_t hi = std::min(sorted.size() - 1, lo + 1);
  const double frac = idx - static_cast<double>(lo);
  return sorted[lo] * (1.0 - frac) + sorted[hi] * frac;
}

} // namespace

SilenceResult detect_silence(std::span<const float> pcm_mono,
                             int sample_rate,
                             const SilenceOptions& opts,
                             std::span<const float> vad_probs) {
  SilenceResult res;
  if (pcm_mono.empty() || sample_rate <= 0) return res;

  const int hop_ms = std::max(1, opts.hop_ms);
  const size_t win_samples = std::max<size_t>(1, static_cast<size_t>(sample_rate * 20 / 1000)); // 20 ms Hann
  const size_t hop_samples = std::max<size_t>(1, static_cast<size_t>(sample_rate * hop_ms / 1000));
  res.duration_sec = static_cast<double>(pcm_mono.size()) / static_cast<double>(sample_rate);
  res.envelope_hop_ms = hop_ms;

  // Precompute Hann window
  std::vector<double> hann(win_samples);
  double hann_sq_sum = 0.0;
  constexpr double kPi = 3.14159265358979323846;
  for (size_t i = 0; i < win_samples; ++i) {
    const double w =
        win_samples > 1 ? 0.5 * (1.0 - std::cos(2.0 * kPi * static_cast<double>(i) / static_cast<double>(win_samples - 1)))
                        : 1.0;
    hann[i] = w;
    hann_sq_sum += w * w;
  }

  const size_t num_frames = (pcm_mono.size() + hop_samples - 1) / hop_samples;
  std::vector<float> env(num_frames, -200.0f);
  std::vector<double> active_dbs;
  active_dbs.reserve(num_frames);

  for (size_t f = 0; f < num_frames; ++f) {
    const size_t start = f * hop_samples;
    double sum_sq = 0.0;
    double w_sum = 0.0;
    for (size_t k = 0; k < win_samples; ++k) {
      if (start + k >= pcm_mono.size()) break;
      const double x = static_cast<double>(pcm_mono[start + k]) * hann[k];
      sum_sq += x * x;
      w_sum += hann[k] * hann[k];
    }
    const double rms = (w_sum > 0.0) ? std::sqrt(sum_sq / w_sum) : 0.0;
    const double db = 20.0 * std::log10(rms + 1e-10);
    env[f] = static_cast<float>(db);
    if (db > -100.0) active_dbs.push_back(db);
  }

  std::sort(active_dbs.begin(), active_dbs.end());
  const double nf = active_dbs.empty() ? -90.0 : percentile(active_dbs, 0.10);
  const double sp = active_dbs.empty() ? -20.0 : percentile(active_dbs, 0.90);
  res.noise_floor_db = nf;

  double thr = opts.threshold_db;
  if (opts.auto_threshold) {
    thr = nf + std::clamp(0.35 * (sp - nf), 6.0, 18.0);
  }
  res.threshold_db = thr;

  const size_t min_sil_frames = std::max<size_t>(1, static_cast<size_t>((opts.min_silence_ms + hop_ms - 1) / hop_ms));
  const size_t leave_frames = std::max<size_t>(1, static_cast<size_t>((30 + hop_ms - 1) / hop_ms)); // 30 ms hysteresis
  const double leave_thr = thr + 3.0;

  const int vad_hop_ms = std::max(1, opts.vad_hop_ms);
  auto vad_prob_at = [&](size_t f) -> float {
    if (vad_probs.empty()) return 0.0f;
    const size_t vad_idx = (f * static_cast<size_t>(hop_ms)) / static_cast<size_t>(vad_hop_ms);
    return vad_probs[std::min(vad_idx, vad_probs.size() - 1)];
  };

  auto is_quiet_frame = [&](size_t f) -> bool {
    if (static_cast<double>(env[f]) >= thr) return false;
    if (opts.use_vad && !vad_probs.empty()) {
      if (vad_prob_at(f) >= 0.35f) return false;
    }
    return true;
  };

  auto is_loud_frame = [&](size_t f) -> bool {
    if (opts.use_vad && !vad_probs.empty()) {
      if (vad_prob_at(f) >= 0.35f) return true;
    }
    return static_cast<double>(env[f]) > leave_thr;
  };

  bool in_silence = false;
  size_t quiet_run_start = 0;
  size_t quiet_run = 0;
  size_t loud_run = 0;
  size_t silence_start = 0;

  auto emit_range = [&](size_t f0, size_t f1) {
    if (f1 <= f0) return;
    double db_sum = 0.0;
    double vad_sum = 0.0;
    for (size_t i = f0; i < f1; ++i) {
      db_sum += static_cast<double>(env[i]);
      if (opts.use_vad && !vad_probs.empty()) {
        vad_sum += static_cast<double>(vad_prob_at(i));
      }
    }
    const double count = static_cast<double>(f1 - f0);
    SilenceRange sr;
    sr.start_sec = static_cast<double>(f0 * hop_ms) / 1000.0;
    sr.end_sec = std::min(res.duration_sec, static_cast<double>(f1 * hop_ms) / 1000.0);
    sr.kind = "silence";
    sr.mean_db = db_sum / count;
    sr.confidence = (opts.use_vad && !vad_probs.empty()) ? std::clamp(1.0 - (vad_sum / count), 0.0, 1.0) : 1.0;
    res.ranges.push_back(std::move(sr));
  };

  for (size_t f = 0; f < num_frames; ++f) {
    if (!in_silence) {
      if (is_quiet_frame(f)) {
        if (quiet_run == 0) quiet_run_start = f;
        ++quiet_run;
        if (quiet_run >= min_sil_frames) {
          in_silence = true;
          silence_start = quiet_run_start;
          loud_run = 0;
        }
      } else {
        quiet_run = 0;
      }
    } else {
      if (is_loud_frame(f)) {
        ++loud_run;
        if (loud_run >= leave_frames) {
          const size_t silence_end = f + 1 - loud_run;
          emit_range(silence_start, silence_end);
          in_silence = false;
          quiet_run = 0;
          loud_run = 0;
        }
      } else {
        loud_run = 0;
      }
    }
  }
  if (in_silence) {
    emit_range(silence_start, num_frames);
  }

  if (opts.detect_breaths) {
    auto breaths =
        detect_breaths(pcm_mono, sample_rate, env, hop_ms, thr, opts.breath_min_ms, opts.breath_max_ms, vad_probs, vad_hop_ms);
    res.ranges.insert(res.ranges.end(), breaths.begin(), breaths.end());
    std::sort(res.ranges.begin(), res.ranges.end(),
              [](const SilenceRange& a, const SilenceRange& b) { return a.start_sec < b.start_sec; });
  }

  // Decimate envelope by max-pooling to <= 20,000 points
  constexpr size_t kMaxEnvPoints = 20000;
  if (env.size() <= kMaxEnvPoints) {
    res.envelope_db = std::move(env);
  } else {
    const size_t stride = (env.size() + kMaxEnvPoints - 1) / kMaxEnvPoints;
    res.envelope_hop_ms = static_cast<int>(static_cast<size_t>(hop_ms) * stride);
    res.envelope_db.reserve((env.size() + stride - 1) / stride);
    for (size_t i = 0; i < env.size(); i += stride) {
      float m = env[i];
      for (size_t j = i + 1; j < std::min(env.size(), i + stride); ++j) {
        if (env[j] > m) m = env[j];
      }
      res.envelope_db.push_back(m);
    }
  }

  return res;
}

} // namespace tx::audio
