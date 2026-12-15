// spec: NATIVE_STACK §6.1 (Windows Media Foundation IMFSourceReader video frame source)
#pragma once

#include <memory>

#include "tx/video/frame_source.hpp"

namespace tx::video {

class MfFrameSource final : public FrameSource {
public:
  MfFrameSource();
  ~MfFrameSource() override;

  Result<VideoInfo> open(const std::filesystem::path& path) override;
  Result<void> seek(double sec) override;
  Result<std::optional<Frame>> next() override;
  [[nodiscard]] const VideoInfo& info() const override { return info_; }

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
  VideoInfo info_;
};

} // namespace tx::video
