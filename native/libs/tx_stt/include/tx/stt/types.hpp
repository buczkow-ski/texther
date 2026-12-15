// spec: NATIVE_STACK §4, ARCHITECTURE §4.5
#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace tx::stt {

enum class Device {
  Auto,
  Cpu,
  Gpu,
};

enum class ModelKind {
  Fast,
  Precise,
  DevTiny,
};

struct VadOptions {
  bool enabled = true;
  float threshold = 0.5f;
  int min_speech_ms = 250;
  int min_silence_ms = 100;
  int speech_pad_ms = 30;
  float max_speech_sec = 30.0f;
};

struct Word {
  std::string text;
  double start_sec = 0.0;
  double end_sec = 0.0;
  float probability = 1.0f;
};

struct Segment {
  int id = 0;
  double start_sec = 0.0;
  double end_sec = 0.0;
  std::string text;
  std::vector<Word> words;
};

struct Transcript {
  std::string language;
  double duration_sec = 0.0;
  std::string model;
  std::string created_at;
  std::vector<Segment> segments;
};

struct BackendInfo {
  std::string backend = "cpu"; // cpu | vulkan | metal
  std::string device_name = "CPU";
  bool fell_back_to_cpu = false;
  bool used_dtw = false;
  bool used_flash_attn = false;
};

struct GpuInfo {
  std::string name;
  std::string backend; // vulkan | metal
  int vram_mb = 0;
};

struct RawToken {
  int32_t id = 0;
  std::string text; // raw BPE UTF-8 bytes (may be partial codepoint)
  int64_t t0 = 0;   // 10 ms units
  int64_t t1 = 0;   // 10 ms units
  int64_t t_dtw = -1; // 10 ms units, -1 if unavailable
  float p = 1.0f;
  bool is_special = false;
};

struct RawSegment {
  int64_t t0 = 0; // 10 ms units
  int64_t t1 = 0; // 10 ms units
  std::vector<RawToken> tokens;
};

} // namespace tx::stt
