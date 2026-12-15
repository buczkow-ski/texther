// spec: NATIVE_STACK §4.2
#pragma once

#include <filesystem>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/cancel.hpp"
#include "tx/base/result.hpp"
#include "tx/stt/types.hpp"

namespace tx::stt {

struct EngineOptions {
  std::filesystem::path model;
  std::optional<std::filesystem::path> vad_model;
  Device device = Device::Auto;
  int gpu_index = 0;
  int threads = 0;
  bool dtw = true;
  ModelKind kind = ModelKind::Fast;
};

struct TranscribeOptions {
  std::string language = "auto";
  bool translate = false;
  int beam_size = 1;
  int best_of = 5;
  std::string initial_prompt;
  VadOptions vad;
  bool emit_partial = true;
};

struct Progress {
  float fraction = 0.0f;
  std::string_view stage;
};

void init_backends(const std::filesystem::path& exe_dir);
std::vector<GpuInfo> enumerate_gpus();
std::string whisper_version_string();

class WhisperEngine {
public:
  ~WhisperEngine();

  // Falls back to CPU if GPU init fails (logs + sets BackendInfo::fell_back_to_cpu).
  static Result<std::unique_ptr<WhisperEngine>> load(const EngineOptions& opts);

  Result<Transcript> transcribe(std::span<const float> pcm16k_mono,
                                double timeline_offset_sec,
                                const TranscribeOptions& opts,
                                const std::function<void(Progress)>& on_progress,
                                const std::function<void(std::span<const Segment>)>& on_segments,
                                const CancelToken& cancel);

  [[nodiscard]] BackendInfo backend() const { return backend_; }

private:
  WhisperEngine();
  struct Impl;
  std::unique_ptr<Impl> impl_;
  BackendInfo backend_;
  EngineOptions opts_;
};

} // namespace tx::stt
