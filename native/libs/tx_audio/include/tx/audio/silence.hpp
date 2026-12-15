// spec: NATIVE_STACK §5.3
#pragma once

#include <span>
#include <string>
#include <vector>

namespace tx::audio {

struct SilenceOptions {
  bool auto_threshold = true;
  double threshold_db = -35.0;
  int min_silence_ms = 300;
  int hop_ms = 10;
  bool detect_breaths = false;
  int breath_min_ms = 120;
  int breath_max_ms = 800;
  bool use_vad = false;
  int vad_hop_ms = 32; // Silero VAD outputs 1 frame per 32 ms (512 samples @ 16 kHz)
};

struct SilenceRange {
  double start_sec = 0.0;
  double end_sec = 0.0;
  std::string kind = "silence"; // silence | breath
  double mean_db = -100.0;
  double confidence = 1.0;
};

struct SilenceResult {
  double duration_sec = 0.0;
  double noise_floor_db = -90.0;
  double threshold_db = -35.0;
  std::vector<SilenceRange> ranges;
  int envelope_hop_ms = 10;
  std::vector<float> envelope_db;
};

// Optional per-frame (hop_ms) speech probability [0..1] from Silero VAD.
SilenceResult detect_silence(std::span<const float> pcm16k_mono,
                             int sample_rate,
                             const SilenceOptions& opts,
                             std::span<const float> vad_probs = {});

} // namespace tx::audio
