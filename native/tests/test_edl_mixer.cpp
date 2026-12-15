#include "tx/audio/edl_mixer.hpp"
#include "tx/audio/resample.hpp"
#include "tx/audio/wav_writer.hpp"

#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <vector>

namespace {

int g_failures = 0;

void expect(bool cond, const char* expr, int line) {
  if (!cond) {
    std::cerr << "FAIL line " << line << ": " << expr << "\n";
    ++g_failures;
  }
}

#define EXPECT(x) expect(static_cast<bool>(x), #x, __LINE__)

void test_soft_limit() {
  // Linear below knee (0.9)
  EXPECT(std::abs(tx::audio::soft_limit(0.0f)) < 1e-6f);
  EXPECT(std::abs(tx::audio::soft_limit(0.5f) - 0.5f) < 1e-6f);
  EXPECT(std::abs(tx::audio::soft_limit(-0.85f) + 0.85f) < 1e-6f);

  // Smoothly compressed and strictly increasing above knee (NOT hard-clipped to 1.0)
  const float a = tx::audio::soft_limit(0.95f);
  const float b = tx::audio::soft_limit(1.20f);
  const float c = tx::audio::soft_limit(3.00f);
  EXPECT(a > 0.90f && a < b);
  EXPECT(b < c && c <= 1.0f);
  EXPECT(std::abs(tx::audio::soft_limit(-1.20f) + b) < 1e-6f);
}

void test_edl_range_overlap_before_speed_and_speed_support() {
  const auto tmp_dir = std::filesystem::temp_directory_path() / "texther_test_edl";
  std::filesystem::create_directories(tmp_dir);
  const auto wav_path = tmp_dir / "ramp.wav";

  // Write a 2.0-second 16 kHz mono ramp from -0.8 to +0.8
  constexpr int kSr = 16000;
  std::vector<float> ramp(kSr * 2);
  for (size_t i = 0; i < ramp.size(); ++i) {
    ramp[i] = -0.8f + 1.6f * (static_cast<float>(i) / static_cast<float>(ramp.size() - 1));
  }
  auto wr = tx::audio::write_wav(wav_path, ramp, kSr, 1, tx::audio::WavFormat::Pcm16);
  EXPECT(static_cast<bool>(wr));

  tx::CancelToken cancel;

  // 1) Out-of-range clip with non-1.0 speed and nonexistent file must be ignored before decoding.
  {
    tx::audio::AudioEdl edl;
    edl.sample_rate = kSr;
    edl.range_start_sec = 0.0;
    edl.range_end_sec = 1.0;

    tx::audio::EdlClip in_range;
    in_range.media_path = wav_path;
    in_range.src_in_sec = 0.0;
    in_range.src_out_sec = 1.0;
    in_range.timeline_start_sec = 0.0;
    in_range.timeline_end_sec = 1.0;
    in_range.speed = 1.0;

    tx::audio::EdlClip out_of_range;
    out_of_range.media_path = tmp_dir / "does_not_exist.wav";
    out_of_range.src_in_sec = 0.0;
    out_of_range.src_out_sec = 2.0;
    out_of_range.timeline_start_sec = 10.0;
    out_of_range.timeline_end_sec = 11.0;
    out_of_range.speed = 2.0;

    edl.clips = {in_range, out_of_range};
    auto res = tx::audio::mix_edl_mono(edl, kSr, cancel);
    EXPECT(static_cast<bool>(res));
    if (res) {
      EXPECT(res.value().size() == static_cast<size_t>(kSr));
      // At t=0.05s ramp is near -0.76, at t=0.95s ramp is near -0.04
      EXPECT(res.value()[800] < -0.6f);
      EXPECT(res.value()[kSr - 800] > -0.2f);
    }
  }

  // 2) 2.0x speed compresses 2.0s ramp [-0.8 .. +0.8] into 1.0s timeline clip
  {
    tx::audio::AudioEdl edl;
    edl.sample_rate = kSr;
    edl.range_start_sec = 0.0;
    edl.range_end_sec = 1.0;

    tx::audio::EdlClip fast_clip;
    fast_clip.media_path = wav_path;
    fast_clip.src_in_sec = 0.0;
    fast_clip.src_out_sec = 2.0;
    fast_clip.timeline_start_sec = 0.0;
    fast_clip.timeline_end_sec = 1.0;
    fast_clip.speed = 2.0;
    edl.clips = {fast_clip};

    auto res = tx::audio::mix_edl_mono(edl, kSr, cancel);
    EXPECT(static_cast<bool>(res));
    if (res) {
      EXPECT(res.value().size() == static_cast<size_t>(kSr));
      // Start near -0.8, end near +0.8 (would be near 0.0 if speed=2.0 were ignored!)
      EXPECT(res.value()[800] < -0.55f);
      EXPECT(res.value()[kSr - 800] > 0.55f);
    }
  }

  // 3) Reversed clip (speed = -1.0) flips ramp so timeline start is +0.8 and end is -0.8
  {
    tx::audio::AudioEdl edl;
    edl.sample_rate = kSr;
    edl.range_start_sec = 0.0;
    edl.range_end_sec = 2.0;

    tx::audio::EdlClip rev_clip;
    rev_clip.media_path = wav_path;
    rev_clip.src_in_sec = 0.0;
    rev_clip.src_out_sec = 2.0;
    rev_clip.timeline_start_sec = 0.0;
    rev_clip.timeline_end_sec = 2.0;
    rev_clip.speed = -1.0;
    edl.clips = {rev_clip};

    auto res = tx::audio::mix_edl_mono(edl, kSr, cancel);
    EXPECT(static_cast<bool>(res));
    if (res) {
      EXPECT(res.value().size() == static_cast<size_t>(kSr * 2));
      EXPECT(res.value()[800] > 0.6f);
      EXPECT(res.value()[kSr * 2 - 800] < -0.6f);
    }
  }

  std::error_code ec;
  std::filesystem::remove_all(tmp_dir, ec);
}

void test_resampler_anti_aliasing() {
  constexpr double kPi = 3.14159265358979323846;
  constexpr int kSrcRate = 48000;
  constexpr int kDstRate = 16000;

  // High-frequency tone at 12 kHz (above 8 kHz Nyquist of 16 kHz) should be strongly attenuated
  std::vector<float> hi_tone(kSrcRate / 4);
  for (size_t i = 0; i < hi_tone.size(); ++i) {
    hi_tone[i] = static_cast<float>(std::sin(2.0 * kPi * 12000.0 * static_cast<double>(i) / kSrcRate));
  }
  const auto hi_out = tx::audio::resample_mono(hi_tone, kSrcRate, kDstRate);
  double hi_sq = 0.0;
  for (size_t i = 200; i + 200 < hi_out.size(); ++i) hi_sq += static_cast<double>(hi_out[i]) * hi_out[i];
  const double hi_rms = std::sqrt(hi_sq / static_cast<double>(hi_out.size() - 400));
  EXPECT(hi_rms < 0.02); // > 30 dB attenuation

  // Passband tone at 1 kHz should preserve amplitude (~0.707 RMS)
  std::vector<float> lo_tone(kSrcRate / 4);
  for (size_t i = 0; i < lo_tone.size(); ++i) {
    lo_tone[i] = static_cast<float>(std::sin(2.0 * kPi * 1000.0 * static_cast<double>(i) / kSrcRate));
  }
  const auto lo_out = tx::audio::resample_mono(lo_tone, kSrcRate, kDstRate);
  double lo_sq = 0.0;
  for (size_t i = 200; i + 200 < lo_out.size(); ++i) lo_sq += static_cast<double>(lo_out[i]) * lo_out[i];
  const double lo_rms = std::sqrt(lo_sq / static_cast<double>(lo_out.size() - 400));
  EXPECT(std::abs(lo_rms - 0.7071) < 0.03);
}

} // namespace

int main() {
  test_soft_limit();
  test_edl_range_overlap_before_speed_and_speed_support();
  test_resampler_anti_aliasing();
  if (g_failures > 0) {
    std::cerr << g_failures << " assertion(s) failed\n";
    return EXIT_FAILURE;
  }
  std::cout << "test_edl_mixer: PASS\n";
  return EXIT_SUCCESS;
}
