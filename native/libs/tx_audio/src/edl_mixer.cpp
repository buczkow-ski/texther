// spec: NATIVE_STACK §5.2
#include "tx/audio/edl_mixer.hpp"

#include <algorithm>
#include <cmath>
#include <list>
#include <memory>

#include "tx/audio/decoder.hpp"
#include "tx/audio/resample.hpp"
#include "tx/base/strings.hpp"

namespace tx::audio {

namespace {

struct CachedDecoder {
  std::filesystem::path path;
  std::unique_ptr<Decoder> decoder;
};

class DecoderLru {
public:
  static constexpr size_t kMaxEntries = 4;

  Result<Decoder*> get(const std::filesystem::path& path) {
    for (auto it = list_.begin(); it != list_.end(); ++it) {
      if (it->path == path) {
        list_.splice(list_.begin(), list_, it);
        return list_.front().decoder.get();
      }
    }
    auto dec = open_best_decoder(path);
    if (!dec) return dec.error();
    if (list_.size() >= kMaxEntries) list_.pop_back();
    list_.push_front(CachedDecoder{path, std::move(dec.value())});
    return list_.front().decoder.get();
  }

private:
  std::list<CachedDecoder> list_;
};

} // namespace

float soft_limit(float x) noexcept {
  const float ax = std::abs(x);
  constexpr float kKnee = 0.9f;
  if (ax <= kKnee) return x;
  // C1-continuous soft-knee limiter mapping [kKnee, inf) -> [kKnee, 1.0)
  const float headroom = 1.0f - kKnee;
  const float shaped = kKnee + headroom * std::tanh((ax - kKnee) / headroom);
  return (x >= 0.0f) ? shaped : -shaped;
}

namespace {

Result<std::vector<float>> mix_edl_mono_with_cache(const AudioEdl& edl,
                                                   int target_rate,
                                                   DecoderLru& cache,
                                                   const CancelToken& cancel) {
  if (target_rate <= 0) return make_error("BAD_REQUEST", "Invalid target sample rate");
  const double total_dur = std::max(0.0, edl.range_end_sec - edl.range_start_sec);
  const size_t total_samples = static_cast<size_t>(std::llround(total_dur * static_cast<double>(target_rate)));
  std::vector<float> mix(total_samples, 0.0f);
  if (total_samples == 0) return mix;

  for (const auto& clip : edl.clips) {
    if (cancel.requested()) return make_error("CANCELLED", "EDL mix cancelled");

    // Check timeline range overlap BEFORE checking speed or opening decoders
    const double overlap_start = std::max(clip.timeline_start_sec, edl.range_start_sec);
    const double overlap_end = std::min(clip.timeline_end_sec, edl.range_end_sec);
    if (overlap_end <= overlap_start) continue;

    const double abs_speed = std::abs(clip.speed);
    if (abs_speed < 1e-6) continue;
    const bool reversed = (clip.speed < 0.0);

    const double tl_offset = overlap_start - clip.timeline_start_sec;
    const double overlap_dur = overlap_end - overlap_start;
    const double src_dur_needed = overlap_dur * abs_speed;

    double src_start = 0.0;
    double src_end = 0.0;
    if (!reversed) {
      src_start = clip.src_in_sec + tl_offset * abs_speed;
      src_end = std::min(clip.src_out_sec, src_start + src_dur_needed);
    } else {
      src_end = std::min(clip.src_out_sec, clip.src_out_sec - tl_offset * abs_speed);
      src_start = std::max(clip.src_in_sec, src_end - src_dur_needed);
    }
    const double read_dur = src_end - src_start;
    if (read_dur <= 0.0) continue;

    auto dec_res = cache.get(clip.media_path);
    if (!dec_res) return dec_res.error();
    Decoder* dec = dec_res.value();

    auto seek_res = dec->seek(src_start);
    if (!seek_res) return seek_res.error();

    const auto& info = dec->info();
    const size_t want_src_frames = static_cast<size_t>(std::llround(read_dur * static_cast<double>(info.sample_rate)));
    if (want_src_frames == 0) continue;
    std::vector<float> raw;
    raw.reserve(want_src_frames * static_cast<size_t>(std::max(1, info.channels)));

    std::vector<float> chunk(4096 * static_cast<size_t>(std::max(1, info.channels)));
    size_t read_frames = 0;
    while (read_frames < want_src_frames) {
      if (cancel.requested()) return make_error("CANCELLED", "EDL mix cancelled");
      const size_t rem_frames = want_src_frames - read_frames;
      const size_t ask_frames = std::min<size_t>(4096, rem_frames);
      double pos_sec = 0.0;
      auto r = dec->read(std::span<float>(chunk.data(), ask_frames * static_cast<size_t>(info.channels)), pos_sec);
      if (!r) return r.error();
      if (r.value() == 0) break;
      raw.insert(raw.end(), chunk.begin(), chunk.begin() + static_cast<std::ptrdiff_t>(r.value() * static_cast<size_t>(info.channels)));
      read_frames += r.value();
    }

    auto mono = downmix_interleaved(raw, info.channels, clip.channel);
    if (reversed) {
      std::reverse(mono.begin(), mono.end());
    }
    const int effective_src_rate =
        std::max(1, static_cast<int>(std::llround(static_cast<double>(info.sample_rate) * abs_speed)));
    auto resampled = resample_mono(mono, effective_src_rate, target_rate);
    const float gain = static_cast<float>(std::pow(10.0, clip.gain_db / 20.0));
    const size_t dst_start =
        static_cast<size_t>(std::llround((overlap_start - edl.range_start_sec) * static_cast<double>(target_rate)));

    for (size_t i = 0; i < resampled.size() && dst_start + i < mix.size(); ++i) {
      mix[dst_start + i] += resampled[i] * gain;
    }
  }

  for (float& s : mix) s = soft_limit(s);
  return mix;
}

} // namespace

Result<std::vector<float>> mix_edl_mono(const AudioEdl& edl, int target_rate, const CancelToken& cancel) {
  DecoderLru cache;
  return mix_edl_mono_with_cache(edl, target_rate, cache, cancel);
}

Result<void> stream_edl_mono(const AudioEdl& edl,
                             int target_rate,
                             double block_sec,
                             const std::function<Result<void>(std::span<const float>, double block_start_sec)>& on_block,
                             const CancelToken& cancel) {
  const double step = std::max(1.0, block_sec);
  DecoderLru cache;
  double t = edl.range_start_sec;
  while (t < edl.range_end_sec) {
    if (cancel.requested()) return make_error("CANCELLED", "EDL stream cancelled");
    AudioEdl sub = edl;
    sub.range_start_sec = t;
    sub.range_end_sec = std::min(edl.range_end_sec, t + step);
    auto block = mix_edl_mono_with_cache(sub, target_rate, cache, cancel);
    if (!block) return block.error();
    auto cb = on_block(block.value(), t);
    if (!cb) return cb;
    t = sub.range_end_sec;
  }
  return ok();
}

} // namespace tx::audio
