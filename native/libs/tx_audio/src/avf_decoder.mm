// spec: NATIVE_STACK §5.1 (macOS AVAssetReader + AVAssetReaderAudioMixOutput float32 decoder)
#include "tx/audio/mf_decoder.hpp"

#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <Foundation/Foundation.h>

#include <algorithm>
#include <cstring>
#include <vector>

#include "tx/base/strings.hpp"

namespace tx::audio {

namespace {

class AvfDecoder final : public Decoder {
public:
  AvfDecoder() = default;
  ~AvfDecoder() override { close(); }

  Result<AudioInfo> open(const std::filesystem::path& path, int /*stream*/) override {
    @autoreleasepool {
      close();
      path_ = path;
      NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path_to_utf8(path).c_str()]];
      asset_ = [AVURLAsset URLAssetWithURL:url options:nil];
      NSArray<AVAssetTrack*>* tracks = [asset_ tracksWithMediaType:AVMediaTypeAudio];
      if (tracks.count == 0) {
        return make_error("DECODE_FAILED", "No audio tracks found via AVFoundation", path_to_utf8(path));
      }
      AVAssetTrack* track = tracks[0];
      info_.duration_sec = CMTimeGetSeconds(asset_.duration);
      info_.sample_rate = 48000;
      info_.channels = 2;
      if (track.formatDescriptions.count > 0) {
        CMAudioFormatDescriptionRef desc = (__bridge CMAudioFormatDescriptionRef)track.formatDescriptions[0];
        const AudioStreamBasicDescription* asbd = CMAudioFormatDescriptionGetStreamBasicDescription(desc);
        if (asbd) {
          info_.sample_rate = static_cast<int>(asbd->mSampleRate);
          info_.channels = static_cast<int>(asbd->mChannelsPerFrame);
        }
      }
      info_.codec = "avf_f32";
      info_.decoder_name = "avf";
      auto st = start_reader_at(0.0);
      if (!st) return st.error();
      return info_;
    }
  }

  Result<size_t> read(std::span<float> interleaved, double& pos_sec) override {
    @autoreleasepool {
      if (!reader_ || !output_ || info_.channels <= 0) {
        return make_error("DECODE_FAILED", "AVF decoder not open");
      }
      pos_sec = cursor_sec_;
      const size_t max_samples =
          (interleaved.size() / static_cast<size_t>(info_.channels)) * static_cast<size_t>(info_.channels);
      size_t copied = 0;

      while (copied < max_samples) {
        if (pending_offset_ < pending_.size()) {
          const size_t avail = pending_.size() - pending_offset_;
          const size_t take = std::min(avail, max_samples - copied);
          std::memcpy(interleaved.data() + copied, pending_.data() + pending_offset_, take * sizeof(float));
          copied += take;
          pending_offset_ += take;
          if (pending_offset_ == pending_.size()) {
            pending_.clear();
            pending_offset_ = 0;
          }
          continue;
        }

        CMSampleBufferRef sb = [output_ copyNextSampleBuffer];
        if (!sb) break;
        CMBlockBufferRef bb = CMSampleBufferGetDataBuffer(sb);
        if (bb) {
          size_t len = 0;
          char* ptr = nullptr;
          if (CMBlockBufferGetDataPointer(bb, 0, nullptr, &len, &ptr) == kCMBlockBufferNoErr && ptr && len > 0) {
            const size_t floats = len / sizeof(float);
            pending_.resize(floats);
            std::memcpy(pending_.data(), ptr, floats * sizeof(float));
            pending_offset_ = 0;
          }
        }
        CFRelease(sb);
      }

      const size_t frames = copied / static_cast<size_t>(info_.channels);
      cursor_sec_ += static_cast<double>(frames) / static_cast<double>(info_.sample_rate);
      return frames;
    }
  }

  Result<void> seek(double sec) override {
    @autoreleasepool {
      return start_reader_at(std::max(0.0, sec));
    }
  }

  const AudioInfo& info() const override { return info_; }

private:
  void close() {
    if (reader_) {
      [reader_ cancelReading];
      reader_ = nil;
    }
    output_ = nil;
    pending_.clear();
    pending_offset_ = 0;
  }

  Result<void> start_reader_at(double sec) {
    close();
    NSError* err = nil;
    reader_ = [[AVAssetReader alloc] initWithAsset:asset_ error:&err];
    if (!reader_ || err) {
      return make_error("DECODE_FAILED", "AVAssetReader init failed");
    }
    NSArray<AVAssetTrack*>* tracks = [asset_ tracksWithMediaType:AVMediaTypeAudio];
    NSDictionary* settings = @{
      AVFormatIDKey : @(kAudioFormatLinearPCM),
      AVLinearPCMBitDepthKey : @(32),
      AVLinearPCMIsFloatKey : @YES,
      AVLinearPCMIsBigEndianKey : @NO,
      AVLinearPCMIsNonInterleaved : @NO,
      AVSampleRateKey : @(info_.sample_rate),
      AVNumberOfChannelsKey : @(info_.channels),
    };
    output_ = [AVAssetReaderAudioMixOutput assetReaderAudioMixOutputWithAudioTracks:tracks audioSettings:settings];
    [reader_ addOutput:output_];
    if (sec > 0.0) {
      CMTime start = CMTimeMakeWithSeconds(sec, 600);
      reader_.timeRange = CMTimeRangeMake(start, kCMTimePositiveInfinity);
    }
    if (![reader_ startReading]) {
      return make_error("DECODE_FAILED", "AVAssetReader startReading failed");
    }
    cursor_sec_ = sec;
    return ok();
  }

  std::filesystem::path path_;
  AVURLAsset* asset_ = nil;
  AVAssetReader* reader_ = nil;
  AVAssetReaderAudioMixOutput* output_ = nil;
  AudioInfo info_;
  std::vector<float> pending_;
  size_t pending_offset_ = 0;
  double cursor_sec_ = 0.0;
};

} // namespace

std::unique_ptr<Decoder> create_platform_audio_decoder() {
  return std::make_unique<AvfDecoder>();
}

} // namespace tx::audio
