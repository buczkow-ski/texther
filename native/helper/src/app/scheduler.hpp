// spec: NATIVE_STACK §9.3, ARCHITECTURE §4.5 (Heavy/light queues, JobRegistry, 16-entry / 10-min LRU)
#pragma once

#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

#include "api/types.hpp"
#include "app/events.hpp"
#include "tx/base/cancel.hpp"
#include "tx/base/json.hpp"
#include "tx/base/result.hpp"
#include "tx/base/thread_pool.hpp"

namespace tx::helper {

enum class JobQueue {
  Heavy, // concurrency 1 (transcribe, model_download)
  Light, // min(2, cores/4) (silence, peaks, track, render_audio, analyze_image)
};

struct JobContext {
  std::string job_id;
  CancelToken cancel;
  std::function<void(double progress, std::string_view stage, int64_t eta_ms)> report_progress;
  std::function<void(const tx::json::Value& segments_json)> report_partial;
};

using JobFn = std::function<Result<tx::json::Value>(JobContext&)>;

class JobScheduler {
public:
  static constexpr size_t kMaxLruEntries = 16;
  static constexpr int64_t kResultTtlMs = 10 * 60 * 1000;

  explicit JobScheduler(EventHub& events, int physical_cores = 4);
  ~JobScheduler();

  std::string enqueue(std::string kind, JobQueue queue, JobFn fn);
  std::optional<api::JobStatusWire> status(const std::string& job_id) const;

  enum class ResultLookup { Ok, NotFound, NotReady };
  ResultLookup get_result(const std::string& job_id, tx::json::Value& out) const;

  bool cancel(const std::string& job_id);
  void shutdown();

private:
  struct JobRecord {
    api::JobStatusWire wire;
    CancelToken cancel;
  };
  struct LruEntry {
    std::string job_id;
    int64_t stored_ms = 0;
    tx::json::Value data;
  };

  void store_result_locked(const std::string& job_id, tx::json::Value data);
  void prune_lru_locked(int64_t now_ms) const;

  EventHub& events_;
  ThreadPool heavy_pool_;
  ThreadPool light_pool_;
  mutable std::mutex mutex_;
  std::map<std::string, std::shared_ptr<JobRecord>> jobs_;
  mutable std::deque<LruEntry> lru_;
};

} // namespace tx::helper
