// spec: NATIVE_STACK §4.4 (Long audio chunking at longest VAD silence within +-30 s)
#pragma once

#include <cstddef>
#include <span>
#include <vector>

namespace tx::stt {

struct AudioChunk {
  size_t start_sample = 0;
  size_t end_sample = 0;
  double start_sec = 0.0;
  double end_sec = 0.0;
};

struct ChunkOptions {
  int sample_rate = 16000;
  double trigger_duration_sec = 20.0 * 60.0; // split when > 20 min
  double target_chunk_sec = 15.0 * 60.0;     // ~15 min chunks
  double search_window_sec = 30.0;           // +-30 s around nominal boundary
  double vad_frame_sec = 0.032;              // 512 samples @ 16 kHz
  float vad_silence_threshold = 0.35f;
};

// Non-overlapping chunk planner; words are never duplicated at boundaries.
std::vector<AudioChunk> plan_audio_chunks(size_t total_samples,
                                          std::span<const float> vad_probs,
                                          const ChunkOptions& opts = {});

} // namespace tx::stt
