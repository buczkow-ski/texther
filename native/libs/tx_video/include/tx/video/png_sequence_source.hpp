// spec: NATIVE_STACK §6.1 (Universal PNG sequence frame source fallback)
#pragma once

#include <filesystem>
#include <string>

#include "tx/video/frame_source.hpp"

namespace tx::video {

class PngSequenceSource final : public FrameSource {
public:
  PngSequenceSource(std::filesystem::path dir, std::string pattern, double fps);

  Result<VideoInfo> open(const std::filesystem::path& path) override;
  Result<void> seek(double sec) override;
  Result<std::optional<Frame>> next() override;
  [[nodiscard]] const VideoInfo& info() const override { return info_; }

private:
  std::filesystem::path frame_path(int64_t idx) const;

  std::filesystem::path dir_;
  std::string pattern_;
  double fps_ = 30.0;
  int64_t start_index_ = 0;
  int64_t frame_count_ = 0;
  int64_t cursor_ = 0;
  VideoInfo info_;
};

} // namespace tx::video
