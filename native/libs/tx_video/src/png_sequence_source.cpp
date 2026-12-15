// spec: NATIVE_STACK §6.1 (Universal PNG sequence fallback source)
#include "tx/video/png_sequence_source.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "tx/base/strings.hpp"
#include "tx/image/png_codec.hpp"

namespace tx::video {

PngSequenceSource::PngSequenceSource(std::filesystem::path dir, std::string pattern, double fps)
    : dir_(std::move(dir)), pattern_(std::move(pattern)), fps_(fps > 0.0 ? fps : 30.0) {}

std::filesystem::path PngSequenceSource::frame_path(int64_t idx) const {
  char buf[512];
  std::snprintf(buf, sizeof(buf), pattern_.c_str(), static_cast<long long>(idx));
  return dir_ / tx::path_from_utf8(buf);
}

Result<VideoInfo> PngSequenceSource::open(const std::filesystem::path& path) {
  if (!path.empty()) dir_ = path;
  if (pattern_.empty()) pattern_ = "frame_%05d.png";

  std::error_code ec;
  if (!std::filesystem::is_directory(dir_, ec)) {
    return make_error("NOT_FOUND", "PNG sequence directory not found", tx::path_to_utf8(dir_));
  }

  start_index_ = std::filesystem::exists(frame_path(0), ec) ? 0 : 1;
  frame_count_ = 0;
  while (std::filesystem::is_regular_file(frame_path(start_index_ + frame_count_), ec)) {
    ++frame_count_;
    if (frame_count_ > 1000000) break;
  }
  if (frame_count_ == 0) {
    return make_error("NOT_FOUND", "No PNG frames matched pattern in directory");
  }

  auto first = tx::image::decode_image_file(frame_path(start_index_));
  if (!first) return first.error();

  info_.width = first.value().width;
  info_.height = first.value().height;
  info_.fps = fps_;
  info_.duration_sec = static_cast<double>(frame_count_) / fps_;
  info_.pixel_aspect = 1.0;
  info_.decoder_name = "pngSequence";
  cursor_ = 0;
  return info_;
}

Result<void> PngSequenceSource::seek(double sec) {
  const int64_t idx = static_cast<int64_t>(std::llround(std::max(0.0, sec) * fps_));
  cursor_ = std::clamp<int64_t>(idx, 0, frame_count_);
  return ok();
}

Result<std::optional<Frame>> PngSequenceSource::next() {
  if (cursor_ >= frame_count_) return std::optional<Frame>(std::nullopt);
  const auto p = frame_path(start_index_ + cursor_);
  auto img = tx::image::decode_image_file(p);
  if (!img) return img.error();

  Frame f;
  f.index = cursor_;
  f.time_sec = static_cast<double>(cursor_) / fps_;
  f.width = img.value().width;
  f.height = img.value().height;
  f.bgra.resize(img.value().rgba.size());
  // Convert RGBA -> BGRA
  for (size_t i = 0; i + 3 < img.value().rgba.size(); i += 4) {
    f.bgra[i + 0] = img.value().rgba[i + 2];
    f.bgra[i + 1] = img.value().rgba[i + 1];
    f.bgra[i + 2] = img.value().rgba[i + 0];
    f.bgra[i + 3] = img.value().rgba[i + 3];
  }
  ++cursor_;
  return std::optional<Frame>(std::move(f));
}

} // namespace tx::video
