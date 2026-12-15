// spec: NATIVE_STACK §4.4, §5.3 (Silero VAD via whisper.cpp when available, energy fallback otherwise)
#include "tx/stt/vad.hpp"

#include <algorithm>
#include <cmath>

#include "tx/base/strings.hpp"

#if defined(TX_HAVE_WHISPER)
#include "whisper.h"
#endif

namespace tx::stt {

Result<std::vector<float>> compute_vad_probabilities(std::span<const float> pcm16k_mono,
                                                     const std::filesystem::path& vad_model_path,
                                                     const VadOptions& opts) {
  constexpr size_t kFrameSamples = 512; // 32 ms @ 16 kHz
  const size_t num_frames = (pcm16k_mono.size() + kFrameSamples - 1) / kFrameSamples;
  if (num_frames == 0) return std::vector<float>{};

#if defined(TX_HAVE_WHISPER)
  if (!vad_model_path.empty() && std::filesystem::exists(vad_model_path)) {
    whisper_vad_context_params vparams = whisper_vad_default_context_params();
    vparams.use_gpu = false;
    whisper_vad_context* vctx =
        whisper_vad_init_from_file_with_params(tx::path_to_utf8(vad_model_path).c_str(), vparams);
    if (vctx) {
      std::vector<float> probs;
      if (whisper_vad_detect_speech(vctx, pcm16k_mono.data(), static_cast<int>(pcm16k_mono.size()))) {
        const int n = whisper_vad_n_probs(vctx);
        const float* p = whisper_vad_probs(vctx);
        if (p && n > 0) {
          probs.assign(p, p + n);
        }
      }
      whisper_vad_free(vctx);
      if (!probs.empty()) return probs;
    }
  }
#else
  (void)vad_model_path;
  (void)opts;
#endif

  // Portable fallback: normalised short-time energy probability estimate
  std::vector<float> probs(num_frames, 0.0f);
  for (size_t f = 0; f < num_frames; ++f) {
    const size_t s0 = f * kFrameSamples;
    const size_t s1 = std::min(pcm16k_mono.size(), s0 + kFrameSamples);
    double sum_sq = 0.0;
    for (size_t i = s0; i < s1; ++i) {
      sum_sq += static_cast<double>(pcm16k_mono[i]) * static_cast<double>(pcm16k_mono[i]);
    }
    const double rms = std::sqrt(sum_sq / static_cast<double>(std::max<size_t>(1, s1 - s0)));
    const double db = 20.0 * std::log10(rms + 1e-10);
    // Sigmoid centred around -40 dB
    probs[f] = static_cast<float>(1.0 / (1.0 + std::exp(-(db + 40.0) * 0.25)));
  }
  return probs;
}

} // namespace tx::stt
