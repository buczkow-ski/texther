// spec: NATIVE_STACK §5.2
#pragma once

#include <span>
#include <string_view>
#include <vector>

namespace tx::audio {

std::vector<float> resample_mono(std::span<const float> input, int src_rate, int dst_rate);

std::vector<float> downmix_interleaved(std::span<const float> interleaved,
                                       int channels,
                                       std::string_view mode = "mix");

} // namespace tx::audio
