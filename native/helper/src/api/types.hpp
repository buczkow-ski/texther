// spec: ARCHITECTURE §4.5, NATIVE_STACK §2 (to_json / from_json for helper wire types)
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "tx/audio/edl_mixer.hpp"
#include "tx/audio/silence.hpp"
#include "tx/base/json.hpp"
#include "tx/base/result.hpp"
#include "tx/stt/model_registry.hpp"
#include "tx/stt/types.hpp"
#include "tx/vision/tracker.hpp"

namespace tx::helper::api {

struct HealthInfo {
  std::string version;
  uint32_t pid = 0;
  std::string started_at;
  std::string platform;
  bool vulkan = false;
  bool metal = false;
  bool accelerate = false;
  std::vector<tx::stt::GpuInfo> gpus;
  std::string whisper_version;
  bool resident = false;
};

struct JobStatusWire {
  std::string job_id;
  std::string kind;
  std::string state; // queued | running | done | failed | cancelled
  double progress = 0.0;
  std::string stage;
  int64_t eta_ms = -1;
  std::string error_code;
  std::string error_message;
};

tx::json::Value to_json(const HealthInfo& h);
tx::json::Value to_json(const tx::stt::ModelStatus& m);
tx::json::Value to_json(const tx::stt::Segment& seg);
tx::json::Value to_json(const tx::stt::Transcript& t);
tx::json::Value to_json(const tx::audio::SilenceResult& s);
tx::json::Value to_json(const tx::vision::TrackFrameOutput& f);
tx::json::Value to_json(const JobStatusWire& j);

Result<tx::audio::AudioEdl> parse_audio_edl(const tx::json::Value& v, bool allow_unc = false);

} // namespace tx::helper::api
