// spec: NATIVE_STACK §5.1
#include "tx/audio/miniaudio_decoder.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>

#include "tx/audio/mf_decoder.hpp"
#include "tx/base/strings.hpp"

#if defined(TX_HAVE_MINIAUDIO)
#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_DEVICE_IO
#define MA_NO_PLAYBACK
#define MA_NO_CAPTURE
#define MA_NO_ENGINE
#define MA_NO_NODE_GRAPH
#define MA_NO_RESOURCE_MANAGER
#include "miniaudio.h"
#endif

namespace tx::audio {

namespace {

uint16_t read_le16(const uint8_t* p) {
  return static_cast<uint16_t>(p[0] | (static_cast<uint16_t>(p[1]) << 8));
}

uint32_t read_le32(const uint8_t* p) {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) |
         (static_cast<uint32_t>(p[3]) << 24);
}

struct WavState {
  std::ifstream file;
  uint64_t data_offset = 0;
  uint64_t data_bytes = 0;
  uint64_t total_frames = 0;
  uint64_t cursor_frame = 0;
  uint16_t audio_format = 1; // 1=PCM, 3=IEEE float
  uint16_t bits_per_sample = 16;
  uint16_t channels = 1;
  uint32_t sample_rate = 44100;
  uint16_t block_align = 2;

  bool open_wav(const std::filesystem::path& path, AudioInfo& out_info) {
    file.open(path, std::ios::binary);
    if (!file.is_open()) return false;

    uint8_t hdr[12];
    if (!file.read(reinterpret_cast<char*>(hdr), 12)) return false;
    const bool is_riff = std::memcmp(hdr, "RIFF", 4) == 0 || std::memcmp(hdr, "RF64", 4) == 0;
    if (!is_riff || std::memcmp(hdr + 8, "WAVE", 4) != 0) return false;

    bool got_fmt = false;
    bool got_data = false;
    uint64_t ds64_data_size = 0;

    while (file && !got_data) {
      uint8_t ch[8];
      if (!file.read(reinterpret_cast<char*>(ch), 8)) break;
      const uint32_t chunk_sz = read_le32(ch + 4);
      const auto chunk_pos = static_cast<uint64_t>(file.tellg());

      if (std::memcmp(ch, "ds64", 4) == 0 && chunk_sz >= 24) {
        uint8_t ds[24];
        if (file.read(reinterpret_cast<char*>(ds), 24)) {
          ds64_data_size = static_cast<uint64_t>(read_le32(ds + 8)) |
                           (static_cast<uint64_t>(read_le32(ds + 12)) << 32);
        }
      } else if (std::memcmp(ch, "fmt ", 4) == 0 && chunk_sz >= 16) {
        uint8_t fmt[16];
        if (!file.read(reinterpret_cast<char*>(fmt), 16)) return false;
        audio_format = read_le16(fmt + 0);
        channels = read_le16(fmt + 2);
        sample_rate = read_le32(fmt + 4);
        block_align = read_le16(fmt + 12);
        bits_per_sample = read_le16(fmt + 14);
        if (audio_format == 0xFFFE && chunk_sz >= 40) {
          uint8_t ext[24];
          if (file.read(reinterpret_cast<char*>(ext), 24)) {
            audio_format = read_le16(ext + 8);
          }
        }
        got_fmt = (channels > 0 && sample_rate > 0 && block_align > 0 &&
                   (audio_format == 1 || audio_format == 3));
      } else if (std::memcmp(ch, "data", 4) == 0) {
        data_offset = chunk_pos;
        data_bytes = (chunk_sz == 0xFFFFFFFFU && ds64_data_size > 0) ? ds64_data_size : chunk_sz;
        got_data = true;
        break;
      }

      const uint64_t next_pos = chunk_pos + chunk_sz + (chunk_sz & 1U);
      file.seekg(static_cast<std::streamoff>(next_pos), std::ios::beg);
    }

    if (!got_fmt || !got_data) return false;
    total_frames = data_bytes / block_align;
    cursor_frame = 0;
    file.clear();
    file.seekg(static_cast<std::streamoff>(data_offset), std::ios::beg);

    out_info.sample_rate = static_cast<int>(sample_rate);
    out_info.channels = static_cast<int>(channels);
    out_info.duration_sec = static_cast<double>(total_frames) / static_cast<double>(sample_rate);
    out_info.codec = (audio_format == 3) ? "pcm_f32le" : ("pcm_s" + std::to_string(bits_per_sample) + "le");
    out_info.decoder_name = "wav";
    return true;
  }

  size_t read_frames(std::span<float> dst, double& pos_sec) {
    if (cursor_frame >= total_frames || channels == 0) return 0;
    const size_t max_frames = dst.size() / channels;
    const uint64_t rem = total_frames - cursor_frame;
    const size_t to_read = static_cast<size_t>(std::min<uint64_t>(max_frames, rem));
    if (to_read == 0) return 0;

    pos_sec = static_cast<double>(cursor_frame) / static_cast<double>(sample_rate);
    std::vector<uint8_t> raw(to_read * block_align);
    file.read(reinterpret_cast<char*>(raw.data()), static_cast<std::streamsize>(raw.size()));
    const size_t frames_got = static_cast<size_t>(file.gcount()) / block_align;
    const size_t total_samples = frames_got * channels;

    if (audio_format == 3 && bits_per_sample == 32) {
      std::memcpy(dst.data(), raw.data(), total_samples * sizeof(float));
    } else if (audio_format == 1 && bits_per_sample == 16) {
      for (size_t i = 0; i < total_samples; ++i) {
        const int16_t s = static_cast<int16_t>(read_le16(raw.data() + i * 2));
        dst[i] = static_cast<float>(s) / 32768.0f;
      }
    } else if (audio_format == 1 && bits_per_sample == 24) {
      for (size_t i = 0; i < total_samples; ++i) {
        const uint8_t* p = raw.data() + i * 3;
        int32_t v = static_cast<int32_t>(p[0]) | (static_cast<int32_t>(p[1]) << 8) |
                    (static_cast<int32_t>(p[2]) << 16);
        if (v & 0x800000) v |= ~0xFFFFFF;
        dst[i] = static_cast<float>(v) / 8388608.0f;
      }
    } else {
      std::fill_n(dst.data(), total_samples, 0.0f);
    }

    cursor_frame += frames_got;
    return frames_got;
  }

  bool seek_sec(double sec) {
    const double clamped = std::clamp(sec, 0.0, static_cast<double>(total_frames) / static_cast<double>(sample_rate));
    cursor_frame = static_cast<uint64_t>(std::llround(clamped * static_cast<double>(sample_rate)));
    if (cursor_frame > total_frames) cursor_frame = total_frames;
    file.clear();
    file.seekg(static_cast<std::streamoff>(data_offset + cursor_frame * block_align), std::ios::beg);
    return file.good();
  }
};

} // namespace

struct MiniaudioDecoder::Impl {
  bool use_wav_fallback = false;
  WavState wav;
#if defined(TX_HAVE_MINIAUDIO)
  bool ma_initialized = false;
  ma_decoder ma{};
  uint64_t ma_cursor = 0;
#endif
};

MiniaudioDecoder::MiniaudioDecoder() : impl_(std::make_unique<Impl>()) {}

MiniaudioDecoder::~MiniaudioDecoder() {
#if defined(TX_HAVE_MINIAUDIO)
  if (impl_ && impl_->ma_initialized) {
    ma_decoder_uninit(&impl_->ma);
  }
#endif
}

Result<AudioInfo> MiniaudioDecoder::open(const std::filesystem::path& path, int /*stream*/) {
#if defined(TX_HAVE_MINIAUDIO)
  if (impl_->ma_initialized) {
    ma_decoder_uninit(&impl_->ma);
    impl_->ma_initialized = false;
  }
  ma_decoder_config cfg = ma_decoder_config_init(ma_format_f32, 0, 0);
  ma_result mr = MA_ERROR;
#ifdef _WIN32
  mr = ma_decoder_init_file_w(path.c_str(), &cfg, &impl_->ma);
#else
  mr = ma_decoder_init_file(path.c_str(), &cfg, &impl_->ma);
#endif
  if (mr == MA_SUCCESS) {
    impl_->ma_initialized = true;
    impl_->use_wav_fallback = false;
    impl_->ma_cursor = 0;
    ma_uint64 total_frames = 0;
    ma_decoder_get_length_in_pcm_frames(&impl_->ma, &total_frames);
    info_.sample_rate = static_cast<int>(impl_->ma.outputSampleRate);
    info_.channels = static_cast<int>(impl_->ma.outputChannels);
    info_.duration_sec =
        info_.sample_rate > 0 ? static_cast<double>(total_frames) / static_cast<double>(info_.sample_rate) : 0.0;
    info_.codec = to_lower_ascii(path_to_utf8(path.extension()));
    info_.decoder_name = "miniaudio";
    return info_;
  }
#endif

  if (impl_->wav.open_wav(path, info_)) {
    impl_->use_wav_fallback = true;
    info_.decoder_name = "miniaudio";
    return info_;
  }

  return make_error("DECODE_FAILED", "miniaudio could not open audio file", path_to_utf8(path));
}

Result<size_t> MiniaudioDecoder::read(std::span<float> interleaved, double& pos_sec) {
  if (impl_->use_wav_fallback) {
    return impl_->wav.read_frames(interleaved, pos_sec);
  }
#if defined(TX_HAVE_MINIAUDIO)
  if (!impl_->ma_initialized) return make_error("DECODE_FAILED", "Decoder not open");
  pos_sec = static_cast<double>(impl_->ma_cursor) / static_cast<double>(info_.sample_rate);
  const ma_uint64 max_frames = static_cast<ma_uint64>(interleaved.size() / static_cast<size_t>(info_.channels));
  ma_uint64 got = 0;
  const ma_result mr = ma_decoder_read_pcm_frames(&impl_->ma, interleaved.data(), max_frames, &got);
  if (mr != MA_SUCCESS && mr != MA_AT_END) {
    return make_error("DECODE_FAILED", "miniaudio read failed");
  }
  impl_->ma_cursor += got;
  return static_cast<size_t>(got);
#else
  return make_error("DECODE_FAILED", "Decoder not open");
#endif
}

Result<void> MiniaudioDecoder::seek(double sec) {
  if (impl_->use_wav_fallback) {
    if (!impl_->wav.seek_sec(sec)) return make_error("DECODE_FAILED", "WAV seek failed");
    return ok();
  }
#if defined(TX_HAVE_MINIAUDIO)
  if (!impl_->ma_initialized) return make_error("DECODE_FAILED", "Decoder not open");
  const ma_uint64 frame = static_cast<ma_uint64>(std::max(0.0, sec) * static_cast<double>(info_.sample_rate));
  if (ma_decoder_seek_to_pcm_frame(&impl_->ma, frame) != MA_SUCCESS) {
    return make_error("DECODE_FAILED", "miniaudio seek failed");
  }
  impl_->ma_cursor = frame;
  return ok();
#else
  return make_error("DECODE_FAILED", "Decoder not open");
#endif
}

Result<std::unique_ptr<Decoder>> open_best_decoder(const std::filesystem::path& path, int stream) {
  const std::string ext = to_lower_ascii(path_to_utf8(path.extension()));
  const bool prefer_miniaudio = (ext == ".wav" || ext == ".flac" || ext == ".mp3");
  std::string last_err;

  if (prefer_miniaudio) {
    auto dec = std::make_unique<MiniaudioDecoder>();
    auto r = dec->open(path, stream);
    if (r) return std::unique_ptr<Decoder>(std::move(dec));
    last_err = r.error().message;
  }

  if (auto plat = create_platform_audio_decoder()) {
    auto r = plat->open(path, stream);
    if (r) return plat;
    if (!last_err.empty()) last_err += "; ";
    last_err += r.error().message;
  }

  if (!prefer_miniaudio) {
    auto dec = std::make_unique<MiniaudioDecoder>();
    auto r = dec->open(path, stream);
    if (r) return std::unique_ptr<Decoder>(std::move(dec));
    if (!last_err.empty()) last_err += "; ";
    last_err += r.error().message;
  }

  std::string msg = "No native audio decoder could open file";
  if (!last_err.empty()) msg += " (" + last_err + ")";
  return make_error("DECODE_FAILED", std::move(msg), path_to_utf8(path));
}

} // namespace tx::audio
