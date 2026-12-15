#include "tx/audio/silence.hpp"

#include <cmath>
#include <cstdlib>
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

void test_vad_32ms_vs_10ms_hop_mapping() {
  // 4.0 seconds of silent PCM at 16 kHz -> 64,000 samples.
  // Silero VAD outputs 1 frame per 32 ms (512 samples) -> 125 VAD frames.
  // Mark speech ONLY during [1.024s, 2.016s) -> VAD indices [32, 63).
  constexpr int kSampleRate = 16000;
  std::vector<float> pcm(kSampleRate * 4, 0.0f);
  std::vector<float> vad_probs(125, 0.0f);
  for (size_t i = 32; i < 63; ++i) {
    vad_probs[i] = 0.9f;
  }

  tx::audio::SilenceOptions opts;
  opts.auto_threshold = false;
  opts.threshold_db = -35.0;
  opts.min_silence_ms = 300;
  opts.hop_ms = 10;
  opts.use_vad = true;
  opts.vad_hop_ms = 32;

  const auto res = tx::audio::detect_silence(pcm, kSampleRate, opts, vad_probs);
  // Expect 2 silence ranges separated by the speech region around [1.02s, 2.02s].
  EXPECT(res.ranges.size() == 2);
  if (res.ranges.size() == 2) {
    EXPECT(res.ranges[0].start_sec >= 0.0 && res.ranges[0].start_sec <= 0.05);
    EXPECT(std::abs(res.ranges[0].end_sec - 1.03) <= 0.08);
    EXPECT(std::abs(res.ranges[1].start_sec - 2.02) <= 0.08);
    EXPECT(std::abs(res.ranges[1].end_sec - 4.00) <= 0.05);
  }
}

void test_custom_hop_ms_and_offset() {
  // 3.0 seconds of silent PCM, speech at VAD frames [31..62) (~1.0s..2.0s), hop_ms = 20.
  constexpr int kSampleRate = 16000;
  std::vector<float> pcm(kSampleRate * 3, 0.0f);
  std::vector<float> vad_probs(94, 0.0f);
  for (size_t i = 31; i < 62; ++i) {
    vad_probs[i] = 0.95f;
  }

  tx::audio::SilenceOptions opts;
  opts.auto_threshold = false;
  opts.threshold_db = -35.0;
  opts.min_silence_ms = 300;
  opts.hop_ms = 20;
  opts.use_vad = true;
  opts.vad_hop_ms = 32;

  auto res = tx::audio::detect_silence(pcm, kSampleRate, opts, vad_probs);
  EXPECT(res.ranges.size() == 2);

  // Verify range offset application (mirrors run_silence In/Out offset)
  constexpr double kOffsetSec = 15.25;
  for (auto& rg : res.ranges) {
    rg.start_sec += kOffsetSec;
    rg.end_sec += kOffsetSec;
  }
  if (res.ranges.size() == 2) {
    EXPECT(std::abs(res.ranges[0].start_sec - 15.25) < 0.05);
    EXPECT(std::abs(res.ranges[0].end_sec - 16.25) < 0.12);
    EXPECT(std::abs(res.ranges[1].start_sec - 17.25) < 0.12);
    EXPECT(std::abs(res.ranges[1].end_sec - 18.25) < 0.05);
  }
}

} // namespace

int main() {
  test_vad_32ms_vs_10ms_hop_mapping();
  test_custom_hop_ms_and_offset();
  if (g_failures > 0) {
    std::cerr << g_failures << " assertion(s) failed\n";
    return EXIT_FAILURE;
  }
  std::cout << "test_silence: PASS\n";
  return EXIT_SUCCESS;
}
