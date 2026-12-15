// spec: NATIVE_STACK §6.1
#pragma once

#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::video {

struct VideoInfo {
  double fps = 30.0;
  double duration_sec = 0.0;
  int width = 0;
  int height = 0;
  double pixel_aspect = 1.0;
  std::string decoder_name;
};

struct Frame {
  int64_t index = 0;
  double time_sec = 0.0;
  int width = 0;
  int height = 0;
  std::vector<uint8_t> bgra; // width * height * 4, top-down BGRA
};

class FrameSource {
public:
  virtual ~FrameSource() = default;
  virtual Result<VideoInfo> open(const std::filesystem::path& path) = 0;
  virtual Result<void> seek(double sec) = 0;
  virtual Result<std::optional<Frame>> next() = 0;
  [[nodiscard]] virtual const VideoInfo& info() const = 0;
};

std::unique_ptr<FrameSource> create_platform_frame_source();

} // namespace tx::video
