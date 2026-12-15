// spec: NATIVE_STACK §8.2 (SDK-independent .txsynth descriptor parser and audio/video generator)
#pragma once

#include <array>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::synth {

enum class SynthKind {
  Tone,
  Silence,
  Solid,
  Gradient,
};

struct RgbaColor {
  uint8_t r = 0;
  uint8_t g = 0;
  uint8_t b = 0;
  uint8_t a = 255;
};

struct VideoDesc {
  int width = 1920;
  int height = 1080;
  double fps = 30.0;
  RgbaColor color{0, 0, 0, 255};
  RgbaColor color2{255, 255, 255, 255};
  double angle_deg = 90.0;
};

struct AudioDesc {
  int sample_rate = 48000;
  int channels = 2;
  double freq_hz = 1000.0;
  double level_dbfs = -14.0;
};

struct SynthDesc {
  int version = 1;
  SynthKind kind = SynthKind::Tone;
  double duration_sec = 1.0;
  VideoDesc video;
  AudioDesc audio;

  [[nodiscard]] bool has_video() const noexcept {
    return kind == SynthKind::Solid || kind == SynthKind::Gradient;
  }
  [[nodiscard]] bool has_audio() const noexcept {
    return kind == SynthKind::Tone || kind == SynthKind::Silence;
  }
};

Result<RgbaColor> parse_hex_color(std::string_view hex);
Result<SynthDesc> parse_synth_json(std::string_view json_text);

// Generates BGRA_4444_8u frame buffer (size = width * height * 4)
void render_video_bgra(const SynthDesc& desc, std::vector<uint8_t>& out_bgra);

// Generates float audio samples starting at `start_sample` with 5 ms fade-in / fade-out
void render_audio_interleaved(const SynthDesc& desc,
                              int64_t start_sample,
                              size_t frame_count,
                              std::span<float> out_interleaved);

} // namespace tx::synth
