// spec: NATIVE_STACK §4.5, §7, PLAN §1.6 (ONLY used by model_download.cpp; HTTPS-only)
#pragma once

#include <cstdint>
#include <functional>
#include <span>
#include <string>
#include <string_view>

#include "tx/base/cancel.hpp"
#include "tx/base/result.hpp"

namespace tx::net {

using DataChunkCallback = std::function<Result<void>(std::span<const uint8_t>)>;
using ResponseHeadersCallback = std::function<Result<void>(int status_code, uint64_t content_length)>;

struct DownloadOptions {
  std::string url;
  uint64_t resume_from_byte = 0;
  std::string user_agent = "TextherHelper/0.1.0";
  int timeout_ms = 60000;
  ResponseHeadersCallback on_response;
};

struct DownloadSummary {
  int status_code = 0;
  uint64_t content_length = 0;
  uint64_t bytes_received = 0;
  bool resumed = false;
};

// Validates HTTPS-only URL (rejects http://, file://, etc.)
bool is_https_url(std::string_view url);

// Streams HTTPS GET response chunks to callback. Redirects allowed only to https:// URLs.
Result<DownloadSummary> https_download_stream(const DownloadOptions& opts,
                                              const DataChunkCallback& on_chunk,
                                              const CancelToken& cancel);

} // namespace tx::net
