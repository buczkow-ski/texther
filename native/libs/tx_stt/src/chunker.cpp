// spec: NATIVE_STACK §4.4 (Long audio non-overlapping chunker at longest VAD silence within +-30 s)
#include "tx/stt/chunker.hpp"

#include <algorithm>
#include <cmath>

namespace tx::stt {

std::vector<AudioChunk> plan_audio_chunks(size_t total_samples,
                                          std::span<const float> vad_probs,
                                          const ChunkOptions& opts) {
  std::vector<AudioChunk> chunks;
  if (total_samples == 0 || opts.sample_rate <= 0) return chunks;

  const double total_sec = static_cast<double>(total_samples) / static_cast<double>(opts.sample_rate);
  if (total_sec <= opts.trigger_duration_sec) {
    chunks.push_back(AudioChunk{0, total_samples, 0.0, total_sec});
    return chunks;
  }

  size_t cursor = 0;
  while (cursor < total_samples) {
    const double cur_sec = static_cast<double>(cursor) / static_cast<double>(opts.sample_rate);
    const double remaining_sec = total_sec - cur_sec;
    if (remaining_sec <= opts.target_chunk_sec + opts.search_window_sec) {
      chunks.push_back(AudioChunk{cursor, total_samples, cur_sec, total_sec});
      break;
    }

    const double nominal_sec = cur_sec + opts.target_chunk_sec;
    double split_sec = nominal_sec;

    if (!vad_probs.empty() && opts.vad_frame_sec > 0.0) {
      const double win_start = std::max(cur_sec + 1.0, nominal_sec - opts.search_window_sec);
      const double win_end = std::min(total_sec - 1.0, nominal_sec + opts.search_window_sec);
      const size_t f0 = std::min(vad_probs.size() - 1, static_cast<size_t>(std::floor(win_start / opts.vad_frame_sec)));
      const size_t f1 = std::min(vad_probs.size(), static_cast<size_t>(std::ceil(win_end / opts.vad_frame_sec)));

      // Find the longest contiguous VAD silence run inside [f0, f1)
      size_t best_start = f0;
      size_t best_len = 0;
      size_t run_start = f0;
      size_t run_len = 0;
      for (size_t f = f0; f < f1; ++f) {
        if (vad_probs[f] < opts.vad_silence_threshold) {
          if (run_len == 0) run_start = f;
          ++run_len;
          if (run_len > best_len) {
            best_len = run_len;
            best_start = run_start;
          }
        } else {
          run_len = 0;
        }
      }
      if (best_len > 0) {
        const double mid_frame = static_cast<double>(best_start) + static_cast<double>(best_len) * 0.5;
        split_sec = mid_frame * opts.vad_frame_sec;
      }
    }

    size_t split_sample = static_cast<size_t>(std::llround(split_sec * static_cast<double>(opts.sample_rate)));
    split_sample = std::clamp(split_sample, cursor + 1, total_samples);
    chunks.push_back(AudioChunk{cursor, split_sample, cur_sec,
                                static_cast<double>(split_sample) / static_cast<double>(opts.sample_rate)});
    cursor = split_sample;
  }

  return chunks;
}

} // namespace tx::stt
