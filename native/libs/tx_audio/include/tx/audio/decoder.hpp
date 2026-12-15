// spec: NATIVE_STACK §5.1
#pragma once

#include <cstddef>
#include <filesystem>
#include <memory>
#include <span>
#include <string>

#include "tx/base/result.hpp"

namespace tx::audio {

struct AudioInfo {
  double duration_sec = 0.0;
  int sample_rate = 0;
  int channels = 0;
  std::string codec;
  std::string decoder_name;
};

class Decoder {
public:
  virtual ~Decoder() = default;
  virtual Result<AudioInfo> open(const std::filesystem::path& path, int stream = 0) = 0;
  // Reads interleaved float samples into `interleaved`; returns frames read (0 on EOF).
  virtual Result<size_t> read(std::span<float> interleaved, double& pos_sec) = 0;
  virtual Result<void> seek(double sec) = 0;
  [[nodiscard]] virtual const AudioInfo& info() const = 0;
};

Result<std::unique_ptr<Decoder>> open_best_decoder(const std::filesystem::path& path, int stream = 0);

} // namespace tx::audio
