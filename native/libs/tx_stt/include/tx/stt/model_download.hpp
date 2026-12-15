// spec: NATIVE_STACK §4.5 (ONLY consumer of tx::net::https_download_stream)
#pragma once

#include <cstdint>
#include <functional>
#include <string_view>

#include "tx/base/cancel.hpp"
#include "tx/base/result.hpp"
#include "tx/stt/model_registry.hpp"

namespace tx::stt {

struct DownloadProgress {
  uint64_t bytes_downloaded = 0;
  uint64_t total_bytes = 0;
  float fraction = 0.0f;
  std::string stage = "downloading";
};

Result<ModelStatus> download_model(const ModelRegistry& registry,
                                   std::string_view model_id,
                                   const std::function<void(DownloadProgress)>& on_progress,
                                   const CancelToken& cancel);

} // namespace tx::stt
