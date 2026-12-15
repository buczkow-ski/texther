// spec: NATIVE_STACK §4.4, §5.3
#pragma once

#include <filesystem>
#include <span>
#include <vector>

#include "tx/base/result.hpp"
#include "tx/stt/types.hpp"

namespace tx::stt {

// Returns per-frame speech probabilities (32 ms / 512 samples @ 16 kHz) in [0..1].
// Uses whisper.cpp Silero VAD when model & whisper are available; falls back to energy-based probabilities otherwise.
Result<std::vector<float>> compute_vad_probabilities(std::span<const float> pcm16k_mono,
                                                     const std::filesystem::path& vad_model_path,
                                                     const VadOptions& opts = {});

} // namespace tx::stt
