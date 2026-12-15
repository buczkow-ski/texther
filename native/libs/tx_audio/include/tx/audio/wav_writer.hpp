// spec: NATIVE_STACK §5.5
#pragma once

#include <cstdint>
#include <filesystem>
#include <span>

#include "tx/base/result.hpp"

namespace tx::audio {

enum class WavFormat {
  Pcm16,
  Pcm24,
  Float32,
};

Result<void> write_wav(const std::filesystem::path& path,
                       std::span<const float> interleaved,
                       int sample_rate,
                       int channels,
                       WavFormat fmt = WavFormat::Pcm16);

} // namespace tx::audio
