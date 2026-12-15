// spec: NATIVE_STACK §5.5 (16/24-bit PCM or 32-bit float, RIFF / RF64 > 4 GB)
#include "tx/audio/wav_writer.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>
#include <vector>

namespace tx::audio {

namespace {

void write_le16(std::ostream& os, uint16_t v) {
  const uint8_t b[2] = {static_cast<uint8_t>(v & 0xFFU), static_cast<uint8_t>((v >> 8) & 0xFFU)};
  os.write(reinterpret_cast<const char*>(b), 2);
}

void write_le32(std::ostream& os, uint32_t v) {
  const uint8_t b[4] = {
      static_cast<uint8_t>(v & 0xFFU),
      static_cast<uint8_t>((v >> 8) & 0xFFU),
      static_cast<uint8_t>((v >> 16) & 0xFFU),
      static_cast<uint8_t>((v >> 24) & 0xFFU),
  };
  os.write(reinterpret_cast<const char*>(b), 4);
}

void write_le64(std::ostream& os, uint64_t v) {
  write_le32(os, static_cast<uint32_t>(v & 0xFFFFFFFFULL));
  write_le32(os, static_cast<uint32_t>((v >> 32) & 0xFFFFFFFFULL));
}

} // namespace

Result<void> write_wav(const std::filesystem::path& path,
                       std::span<const float> interleaved,
                       int sample_rate,
                       int channels,
                       WavFormat fmt) {
  if (sample_rate <= 0 || channels <= 0) {
    return make_error("BAD_REQUEST", "Invalid WAV sample rate or channel count");
  }
  if (path.has_parent_path()) {
    std::error_code ec;
    std::filesystem::create_directories(path.parent_path(), ec);
  }

  std::ofstream os(path, std::ios::binary | std::ios::trunc);
  if (!os.is_open()) {
    return make_error("INTERNAL", "Failed to open WAV output file");
  }

  const uint16_t bits = (fmt == WavFormat::Pcm16) ? 16 : (fmt == WavFormat::Pcm24 ? 24 : 32);
  const uint16_t format_tag = (fmt == WavFormat::Float32) ? 3 : 1;
  const uint16_t bytes_per_sample = static_cast<uint16_t>(bits / 8);
  const uint16_t block_align = static_cast<uint16_t>(channels * bytes_per_sample);
  const uint32_t byte_rate = static_cast<uint32_t>(sample_rate) * block_align;
  const uint64_t data_bytes = static_cast<uint64_t>(interleaved.size()) * bytes_per_sample;
  const uint64_t frame_count = static_cast<uint64_t>(interleaved.size()) / static_cast<uint64_t>(channels);
  const bool use_rf64 = (data_bytes + 36ULL) > 0xFFFFFFFFULL;

  if (use_rf64) {
    os.write("RF64", 4);
    write_le32(os, 0xFFFFFFFFU);
    os.write("WAVE", 4);
    os.write("ds64", 4);
    write_le32(os, 28);
    write_le64(os, data_bytes + 72ULL); // RIFF size
    write_le64(os, data_bytes);         // data size
    write_le64(os, frame_count);        // sample count
    write_le32(os, 0);                  // table length
  } else {
    os.write("RIFF", 4);
    write_le32(os, static_cast<uint32_t>(36ULL + data_bytes));
    os.write("WAVE", 4);
  }

  os.write("fmt ", 4);
  write_le32(os, 16);
  write_le16(os, format_tag);
  write_le16(os, static_cast<uint16_t>(channels));
  write_le32(os, static_cast<uint32_t>(sample_rate));
  write_le32(os, byte_rate);
  write_le16(os, block_align);
  write_le16(os, bits);

  os.write("data", 4);
  write_le32(os, use_rf64 ? 0xFFFFFFFFU : static_cast<uint32_t>(data_bytes));

  if (fmt == WavFormat::Float32) {
    os.write(reinterpret_cast<const char*>(interleaved.data()),
             static_cast<std::streamsize>(interleaved.size() * sizeof(float)));
  } else if (fmt == WavFormat::Pcm16) {
    std::vector<int16_t> buf(interleaved.size());
    for (size_t i = 0; i < interleaved.size(); ++i) {
      const float clamped = std::clamp(interleaved[i], -1.0f, 1.0f);
      buf[i] = static_cast<int16_t>(std::lrintf(clamped * 32767.0f));
    }
    os.write(reinterpret_cast<const char*>(buf.data()), static_cast<std::streamsize>(buf.size() * sizeof(int16_t)));
  } else {
    std::vector<uint8_t> buf(interleaved.size() * 3);
    for (size_t i = 0; i < interleaved.size(); ++i) {
      const float clamped = std::clamp(interleaved[i], -1.0f, 1.0f);
      const int32_t v = static_cast<int32_t>(std::lrintf(clamped * 8388607.0f));
      buf[i * 3 + 0] = static_cast<uint8_t>(v & 0xFF);
      buf[i * 3 + 1] = static_cast<uint8_t>((v >> 8) & 0xFF);
      buf[i * 3 + 2] = static_cast<uint8_t>((v >> 16) & 0xFF);
    }
    os.write(reinterpret_cast<const char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
  }

  if (!os.good()) return make_error("INTERNAL", "Failed writing WAV data");
  return ok();
}

} // namespace tx::audio
