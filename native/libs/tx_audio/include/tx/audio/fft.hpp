// spec: NATIVE_STACK §5.3 (In-house radix-2 FFT for breath spectral flatness)
#pragma once

#include <cmath>
#include <complex>
#include <cstddef>
#include <vector>

namespace tx::audio {

inline void fft_radix2(std::vector<std::complex<double>>& buf) {
  const size_t n = buf.size();
  if (n <= 1 || (n & (n - 1)) != 0) return;

  for (size_t i = 1, j = 0; i < n; ++i) {
    size_t bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) std::swap(buf[i], buf[j]);
  }

  constexpr double kPi = 3.14159265358979323846;
  for (size_t len = 2; len <= n; len <<= 1) {
    const double angle = -2.0 * kPi / static_cast<double>(len);
    const std::complex<double> wlen(std::cos(angle), std::sin(angle));
    for (size_t i = 0; i < n; i += len) {
      std::complex<double> w(1.0, 0.0);
      for (size_t j = 0; j < len / 2; ++j) {
        const auto u = buf[i + j];
        const auto v = buf[i + j + len / 2] * w;
        buf[i + j] = u + v;
        buf[i + j + len / 2] = u - v;
        w *= wlen;
      }
    }
  }
}

} // namespace tx::audio
