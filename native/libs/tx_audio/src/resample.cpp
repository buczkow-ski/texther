// spec: NATIVE_STACK §5.2
#include "tx/audio/resample.hpp"

#include <algorithm>
#include <cmath>

namespace tx::audio {

std::vector<float> downmix_interleaved(std::span<const float> interleaved,
                                       int channels,
                                       std::string_view mode) {
  if (channels <= 0 || interleaved.empty()) return {};
  const size_t ch = static_cast<size_t>(channels);
  const size_t frames = interleaved.size() / ch;
  std::vector<float> out(frames);
  if (ch == 1 || mode == "left") {
    for (size_t i = 0; i < frames; ++i) out[i] = interleaved[i * ch];
  } else if (mode == "right") {
    const size_t idx = ch > 1 ? 1 : 0;
    for (size_t i = 0; i < frames; ++i) out[i] = interleaved[i * ch + idx];
  } else {
    const float inv = 1.0f / static_cast<float>(ch);
    for (size_t i = 0; i < frames; ++i) {
      float sum = 0.0f;
      for (size_t c = 0; c < ch; ++c) sum += interleaved[i * ch + c];
      out[i] = sum * inv;
    }
  }
  return out;
}

std::vector<float> resample_mono(std::span<const float> input, int src_rate, int dst_rate) {
  if (input.empty() || src_rate <= 0 || dst_rate <= 0) return {};
  if (src_rate == dst_rate) return std::vector<float>(input.begin(), input.end());

  const double ratio = static_cast<double>(dst_rate) / static_cast<double>(src_rate);
  const size_t out_len = std::max<size_t>(1, static_cast<size_t>(std::llround(static_cast<double>(input.size()) * ratio)));
  std::vector<float> out(out_len);

  // Blackman-windowed sinc resampler (proper anti-aliasing FIR filter when downsampling)
  constexpr double kPi = 3.14159265358979323846;
  const double step = static_cast<double>(src_rate) / static_cast<double>(dst_rate);
  const double cutoff = (dst_rate < src_rate) ? (0.92 * ratio) : 0.95;
  const int radius = (dst_rate < src_rate)
                         ? std::clamp(static_cast<int>(std::ceil(6.0 / std::max(0.05, cutoff))), 8, 48)
                         : 6;
  const double inv_radius = 1.0 / static_cast<double>(radius);
  const int max_idx = static_cast<int>(input.size()) - 1;

  for (size_t i = 0; i < out_len; ++i) {
    const double pos = static_cast<double>(i) * step;
    const int center = static_cast<int>(std::floor(pos));
    const int lo = std::max(0, center - radius + 1);
    const int hi = std::min(max_idx, center + radius);

    double acc = 0.0;
    double w_sum = 0.0;
    for (int k = lo; k <= hi; ++k) {
      const double d = static_cast<double>(k) - pos;
      const double u = d * inv_radius;
      if (u <= -1.0 || u >= 1.0) continue;
      const double x = d * cutoff;
      const double sinc = (std::abs(x) < 1e-9) ? 1.0 : (std::sin(kPi * x) / (kPi * x));
      const double win = 0.42 + 0.5 * std::cos(kPi * u) + 0.08 * std::cos(2.0 * kPi * u);
      const double w = sinc * win;
      acc += static_cast<double>(input[static_cast<size_t>(k)]) * w;
      w_sum += w;
    }
    out[i] = (std::abs(w_sum) > 1e-12) ? static_cast<float>(acc / w_sum)
                                       : input[static_cast<size_t>(std::clamp(center, 0, max_idx))];
  }
  return out;
}

} // namespace tx::audio
