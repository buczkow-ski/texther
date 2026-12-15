// spec: NATIVE_STACK §6.1 (macOS AVAssetReaderTrackOutput 32BGRA frame source)
#include "tx/video/frame_source.hpp"

#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>

#include <algorithm>
#include <cmath>
#include <cstring>

#include "tx/base/strings.hpp"

namespace tx::video {

namespace {

class AvfFrameSource final : public FrameSource {
public:
  AvfFrameSource() = default;
  ~AvfFrameSource() override { close(); }

  Result<VideoInfo> open(const std::filesystem::path& path) override {
    @autoreleasepool {
      close();
      NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:tx::path_to_utf8(path).c_str()]];
      asset_ = [AVURLAsset URLAssetWithURL:url options:nil];
      NSArray<AVAssetTrack*>* tracks = [asset_ tracksWithMediaType:AVMediaTypeVideo];
      if (tracks.count == 0) {
        return make_error("DECODE_FAILED", "No video tracks found via AVFoundation", tx::path_to_utf8(path));
      }
      track_ = tracks[0];
      CGSize sz = track_.naturalSize;
      info_.width = static_cast<int>(std::llround(std::abs(sz.width)));
      info_.height = static_cast<int>(std::llround(std::abs(sz.height)));
      info_.fps = track_.nominalFrameRate > 0 ? static_cast<double>(track_.nominalFrameRate) : 30.0;
      info_.duration_sec = CMTimeGetSeconds(asset_.duration);
      info_.pixel_aspect = 1.0;
      info_.decoder_name = "avf";
      auto st = start_at(0.0);
      if (!st) return st.error();
      return info_;
    }
  }

  Result<void> seek(double sec) override {
    @autoreleasepool {
      return start_at(std::max(0.0, sec));
    }
  }

  Result<std::optional<Frame>> next() override {
    @autoreleasepool {
      if (!reader_ || !output_) return make_error("DECODE_FAILED", "AVF frame source not open");
      CMSampleBufferRef sb = [output_ copyNextSampleBuffer];
      if (!sb) return std::optional<Frame>(std::nullopt);

      CVImageBufferRef img = CMSampleBufferGetImageBuffer(sb);
      CMTime pts = CMSampleBufferGetPresentationTimeStamp(sb);
      Frame frame;
      frame.index = frame_index_++;
      frame.time_sec = CMTimeGetSeconds(pts);

      if (img) {
        CVPixelBufferLockBaseAddress(img, kCVPixelBufferLock_ReadOnly);
        const size_t w = CVPixelBufferGetWidth(img);
        const size_t h = CVPixelBufferGetHeight(img);
        const size_t bpr = CVPixelBufferGetBytesPerRow(img);
        const uint8_t* base = static_cast<const uint8_t*>(CVPixelBufferGetBaseAddress(img));
        frame.width = static_cast<int>(w);
        frame.height = static_cast<int>(h);
        frame.bgra.resize(w * h * 4U);
        for (size_t y = 0; y < h; ++y) {
          std::memcpy(frame.bgra.data() + y * w * 4U, base + y * bpr, w * 4U);
        }
        CVPixelBufferUnlockBaseAddress(img, kCVPixelBufferLock_ReadOnly);
      }
      CFRelease(sb);
      return std::optional<Frame>(std::move(frame));
    }
  }

  const VideoInfo& info() const override { return info_; }

private:
  void close() {
    if (reader_) {
      [reader_ cancelReading];
      reader_ = nil;
    }
    output_ = nil;
  }

  Result<void> start_at(double sec) {
    close();
    NSError* err = nil;
    reader_ = [[AVAssetReader alloc] initWithAsset:asset_ error:&err];
    if (!reader_ || err) return make_error("DECODE_FAILED", "AVAssetReader init failed");
    NSDictionary* attrs = @{
      (id)kCVPixelBufferPixelFormatTypeKey : @(kCVPixelFormatType_32BGRA),
    };
    output_ = [AVAssetReaderTrackOutput assetReaderTrackOutputWithTrack:track_ outputSettings:attrs];
    output_.alwaysCopiesSampleData = NO;
    [reader_ addOutput:output_];
    if (sec > 0.0) {
      reader_.timeRange = CMTimeRangeMake(CMTimeMakeWithSeconds(sec, 600), kCMTimePositiveInfinity);
    }
    if (![reader_ startReading]) return make_error("DECODE_FAILED", "AVAssetReader startReading failed");
    frame_index_ = static_cast<int64_t>(std::llround(sec * info_.fps));
    return ok();
  }

  AVURLAsset* asset_ = nil;
  AVAssetTrack* track_ = nil;
  AVAssetReader* reader_ = nil;
  AVAssetReaderTrackOutput* output_ = nil;
  int64_t frame_index_ = 0;
  VideoInfo info_;
};

} // namespace

std::unique_ptr<FrameSource> create_platform_frame_source() {
  return std::make_unique<AvfFrameSource>();
}

} // namespace tx::video
