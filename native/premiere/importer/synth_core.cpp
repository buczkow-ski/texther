// spec: NATIVE_STACK §8.2
#include "synth_core.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>

#include "tx/base/json.hpp"

namespace tx::synth {

Result<RgbaColor> parse_hex_color(std::string_view hex) {
  if (hex.empty()) return make_error("BAD_REQUEST", "Empty hex color");
  if (hex[0] == '#') hex.remove_prefix(1);
  if (hex.size() != 6 && hex.size() != 8) {
    return make_error("BAD_REQUEST", "Hex color must be #RRGGBB or #RRGGBBAA");
  }
  auto byte_at = [&](size_t pos) -> int {
    auto hv = [](char c) -> int {
      if (c >= '0' && c <= '9') return c - '0';
      if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
      if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
      return -1;
    };
    const int hi = hv(hex[pos]);
    const int lo = hv(hex[pos + 1]);
    return (hi < 0 || lo < 0) ? -1 : ((hi << 4) | lo);
  };
  const int r = byte_at(0);
  const int g = byte_at(2);
  const int b = byte_at(4);
  const int a = (hex.size() == 8) ? byte_at(6) : 255;
  if (r < 0 || g < 0 || b < 0 || a < 0) return make_error("BAD_REQUEST", "Invalid hex color digits");
  return RgbaColor{static_cast<uint8_t>(r), static_cast<uint8_t>(g), static_cast<uint8_t>(b), static_cast<uint8_t>(a)};
}

Result<SynthDesc> parse_synth_json(std::string_view json_text) {
  auto parsed = tx::json::parse(json_text);
  if (!parsed) return parsed.error();
  if (!parsed.value().is_object()) return make_error("BAD_REQUEST", ".txsynth root must be object");

  const auto& root = parsed.value();
  if (auto* fmt = root.find("format"); !fmt || fmt->as_string_or("") != "texther.synth") {
    return make_error("BAD_REQUEST", ".txsynth format must be 'texther.synth'");
  }
  SynthDesc desc;
  if (auto* v = root.find("version")) desc.version = static_cast<int>(v->as_int(1));
  if (desc.version != 1) return make_error("UNSUPPORTED", "Unsupported .txsynth version");

  const auto* kind_v = root.find("kind");
  if (!kind_v || !kind_v->is_string()) return make_error("BAD_REQUEST", ".txsynth missing kind");
  const std::string& kind_s = kind_v->as_string();
  if (kind_s == "tone") desc.kind = SynthKind::Tone;
  else if (kind_s == "silence") desc.kind = SynthKind::Silence;
  else if (kind_s == "solid") desc.kind = SynthKind::Solid;
  else if (kind_s == "gradient") desc.kind = SynthKind::Gradient;
  else return make_error("BAD_REQUEST", "Unknown .txsynth kind: " + kind_s);

  if (auto* d = root.find("durationSec")) desc.duration_sec = d->as_number(1.0);
  if (desc.duration_sec <= 0.0) return make_error("BAD_REQUEST", "durationSec must be positive");

  if (const auto* vid = root.find("video"); vid && vid->is_object()) {
    if (auto* v = vid->find("width")) desc.video.width = std::clamp<int>(static_cast<int>(v->as_int(1920)), 1, 16384);
    if (auto* v = vid->find("height")) desc.video.height = std::clamp<int>(static_cast<int>(v->as_int(1080)), 1, 16384);
    if (auto* v = vid->find("fps")) desc.video.fps = std::max(1.0, v->as_number(30.0));
    if (auto* v = vid->find("angleDeg")) desc.video.angle_deg = v->as_number(90.0);
    if (auto* v = vid->find("color"); v && v->is_string()) {
      auto c = parse_hex_color(v->as_string());
      if (!c) return c.error();
      desc.video.color = c.value();
    }
    if (auto* v = vid->find("color2"); v && v->is_string()) {
      auto c = parse_hex_color(v->as_string());
      if (!c) return c.error();
      desc.video.color2 = c.value();
    }
  }

  if (const auto* aud = root.find("audio"); aud && aud->is_object()) {
    if (auto* v = aud->find("sampleRate")) desc.audio.sample_rate = std::clamp<int>(static_cast<int>(v->as_int(48000)), 8000, 192000);
    if (auto* v = aud->find("channels")) desc.audio.channels = std::clamp<int>(static_cast<int>(v->as_int(2)), 1, 8);
    if (auto* v = aud->find("freqHz")) desc.audio.freq_hz = std::clamp(v->as_number(1000.0), 20.0, 20000.0);
    if (auto* v = aud->find("levelDbfs")) desc.audio.level_dbfs = std::clamp(v->as_number(-14.0), -120.0, 0.0);
  }

  return desc;
}

void render_video_bgra(const SynthDesc& desc, std::vector<uint8_t>& out_bgra) {
  const int w = desc.video.width;
  const int h = desc.video.height;
  out_bgra.resize(static_cast<size_t>(w) * static_cast<size_t>(h) * 4U);

  if (desc.kind == SynthKind::Solid) {
    for (int y = 0; y < h; ++y) {
      for (int x = 0; x < w; ++x) {
        const size_t idx = (static_cast<size_t>(y) * static_cast<size_t>(w) + static_cast<size_t>(x)) * 4U;
        out_bgra[idx + 0] = desc.video.color.b;
        out_bgra[idx + 1] = desc.video.color.g;
        out_bgra[idx + 2] = desc.video.color.r;
        out_bgra[idx + 3] = desc.video.color.a;
      }
    }
    return;
  }

  constexpr double kPi = 3.14159265358979323846;
  const double rad = desc.video.angle_deg * kPi / 180.0;
  const double dx = std::cos(rad);
  const double dy = std::sin(rad);

  for (int y = 0; y < h; ++y) {
    const double ny = (h > 1) ? (static_cast<double>(y) / static_cast<double>(h - 1) - 0.5) : 0.0;
    for (int x = 0; x < w; ++x) {
      const double nx = (w > 1) ? (static_cast<double>(x) / static_cast<double>(w - 1) - 0.5) : 0.0;
      const double t = std::clamp(nx * dx + ny * dy + 0.5, 0.0, 1.0);
      auto lerp = [t](uint8_t a, uint8_t b) -> uint8_t {
        return static_cast<uint8_t>(std::clamp(std::llround(a + (b - a) * t), 0LL, 255LL));
      };
      const size_t idx = (static_cast<size_t>(y) * static_cast<size_t>(w) + static_cast<size_t>(x)) * 4U;
      out_bgra[idx + 0] = lerp(desc.video.color.b, desc.video.color2.b);
      out_bgra[idx + 1] = lerp(desc.video.color.g, desc.video.color2.g);
      out_bgra[idx + 2] = lerp(desc.video.color.r, desc.video.color2.r);
      out_bgra[idx + 3] = lerp(desc.video.color.a, desc.video.color2.a);
    }
  }
}

void render_audio_interleaved(const SynthDesc& desc,
                              int64_t start_sample,
                              size_t frame_count,
                              std::span<float> out_interleaved) {
  const int ch = std::max(1, desc.audio.channels);
  const size_t needed = frame_count * static_cast<size_t>(ch);
  if (out_interleaved.size() < needed) return;

  if (desc.kind == SynthKind::Silence) {
    std::fill_n(out_interleaved.data(), needed, 0.0f);
    return;
  }

  const int64_t total_samples = static_cast<int64_t>(std::llround(desc.duration_sec * static_cast<double>(desc.audio.sample_rate)));
  const int64_t fade_samples = std::max<int64_t>(1, static_cast<int64_t>(desc.audio.sample_rate * 5 / 1000)); // 5 ms fade
  const double amp = std::pow(10.0, desc.audio.level_dbfs / 20.0);
  constexpr double kTwoPi = 6.28318530717958647692;

  for (size_t i = 0; i < frame_count; ++i) {
    const int64_t s = start_sample + static_cast<int64_t>(i);
    double env = 1.0;
    if (s < 0 || s >= total_samples) {
      env = 0.0;
    } else {
      if (s < fade_samples) env = std::min(env, static_cast<double>(s) / static_cast<double>(fade_samples));
      if (total_samples - 1 - s < fade_samples) {
        env = std::min(env, static_cast<double>(total_samples - 1 - s) / static_cast<double>(fade_samples));
      }
    }
    const double t = static_cast<double>(s) / static_cast<double>(desc.audio.sample_rate);
    const float sample = static_cast<float>(amp * env * std::sin(kTwoPi * desc.audio.freq_hz * t));
    for (int c = 0; c < ch; ++c) {
      out_interleaved[i * static_cast<size_t>(ch) + static_cast<size_t>(c)] = sample;
    }
  }
}

} // namespace tx::synth
