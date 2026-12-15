// spec: NATIVE_STACK §5.1, §12
#pragma once

#include <memory>

#include "tx/audio/decoder.hpp"

namespace tx::audio {

class MfDecoder final : public Decoder {
public:
  MfDecoder();
  ~MfDecoder() override;

  Result<AudioInfo> open(const std::filesystem::path& path, int stream = 0) override;
  Result<size_t> read(std::span<float> interleaved, double& pos_sec) override;
  Result<void> seek(double sec) override;
  [[nodiscard]] const AudioInfo& info() const override { return info_; }

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
  AudioInfo info_;
};

std::unique_ptr<Decoder> create_platform_audio_decoder();

} // namespace tx::audio
