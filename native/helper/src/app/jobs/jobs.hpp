// spec: NATIVE_STACK §4, §5, §6, §9.3 (Shared job implementations used by daemon & offline CLI)
#pragma once

#include <filesystem>
#include <vector>

#include "app/scheduler.hpp"
#include "tx/base/json.hpp"
#include "tx/base/result.hpp"
#include "tx/stt/model_registry.hpp"

namespace tx::helper::jobs {

// Decodes an AudioSource JSON object ({kind:'file'|'edl'}) into mono float PCM at target_rate.
Result<std::vector<float>> decode_audio_source(const tx::json::Value& audio_src,
                                               int target_rate,
                                               const CancelToken& cancel,
                                               double& out_offset_sec);

Result<tx::json::Value> run_transcribe(const tx::json::Value& body,
                                       const tx::stt::ModelRegistry& registry,
                                       JobContext& ctx);

Result<tx::json::Value> run_silence(const tx::json::Value& body,
                                    const tx::stt::ModelRegistry& registry,
                                    JobContext& ctx);

Result<tx::json::Value> run_peaks(const tx::json::Value& body, JobContext& ctx);

Result<tx::json::Value> run_track(const tx::json::Value& body, JobContext& ctx);

Result<tx::json::Value> run_render_audio(const tx::json::Value& body, JobContext& ctx);

Result<tx::json::Value> run_analyze_image(const tx::json::Value& body, JobContext& ctx);

Result<tx::json::Value> run_model_download(const std::string& model_id,
                                           const tx::stt::ModelRegistry& registry,
                                           JobContext& ctx);

} // namespace tx::helper::jobs
