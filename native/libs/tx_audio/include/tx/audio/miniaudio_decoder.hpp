// spec: NATIVE_STACK §5.1
#pragma once

#include <cstdint>
#include <fstream>
#include <memory>
#include <vector>

#include "tx/audio/decoder.hpp"

namespace tx::audio {

class MiniaudioDecoder final : public Decoder {
public:
  MiniaudioDecoder();
  ~MiniaudioDecoder() override;

  Result<AudioInfo> open(const std::filesystem::path& path, int stream = 0) override;
  Result<size_t> read(std::span<float> interleaved, double& pos_sec) override;
  Result<void> seek(double sec) override;
  [[nodiscard]] const AudioInfo& info() const override { return info_; }

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
  AudioInfo info_;
};

} // namespace tx::audio
