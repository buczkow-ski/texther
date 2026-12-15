// spec: NATIVE_STACK §9.3, ARCHITECTURE §4.5
#include "app/scheduler.hpp"

#include <algorithm>

#include "tx/base/log.hpp"
#include "tx/base/time.hpp"
#include "tx/base/uuid.hpp"

namespace tx::helper {

JobScheduler::JobScheduler(EventHub& events, int physical_cores)
    : events_(events),
      heavy_pool_(1),
      light_pool_(static_cast<size_t>(std::max(1, std::min(2, physical_cores / 4)))) {}

JobScheduler::~JobScheduler() {
  shutdown();
}

std::string JobScheduler::enqueue(std::string kind, JobQueue queue, JobFn fn) {
  auto rec = std::make_shared<JobRecord>();
  rec->wire.job_id = tx::generate_job_id();
  rec->wire.kind = std::move(kind);
  rec->wire.state = "queued";
  rec->wire.progress = 0.0;
  rec->wire.stage = "queued";

  const std::string id = rec->wire.job_id;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    jobs_[id] = rec;
  }

  auto runner = [this, rec, fn = std::move(fn)]() {
    if (rec->cancel.requested()) {
      {
        std::lock_guard<std::mutex> lock(mutex_);
        rec->wire.state = "cancelled";
      }
      tx::json::Value ev = tx::json::Value::object();
      ev["type"] = "job.cancelled";
      ev["jobId"] = rec->wire.job_id;
      events_.broadcast(ev);
      return;
    }

    {
      std::lock_guard<std::mutex> lock(mutex_);
      rec->wire.state = "running";
      rec->wire.stage = rec->wire.kind;
    }
    events_.emit_job_progress(rec->wire.job_id, 0.0, rec->wire.kind);

    JobContext ctx;
    ctx.job_id = rec->wire.job_id;
    ctx.cancel = rec->cancel;
    ctx.report_progress = [this, rec](double p, std::string_view stage, int64_t eta_ms) {
      {
        std::lock_guard<std::mutex> lock(mutex_);
        rec->wire.progress = std::clamp(p, 0.0, 1.0);
        rec->wire.stage = std::string(stage);
        rec->wire.eta_ms = eta_ms;
      }
      events_.emit_job_progress(rec->wire.job_id, p, std::string(stage), eta_ms);
    };
    ctx.report_partial = [this, rec](const tx::json::Value& segs) {
      tx::json::Value ev = tx::json::Value::object();
      ev["type"] = "job.partial";
      ev["jobId"] = rec->wire.job_id;
      ev["segments"] = segs;
      events_.broadcast(ev);
    };

    try {
      auto res = fn(ctx);
      if (rec->cancel.requested() || (!res && res.error().code == "CANCELLED")) {
        {
          std::lock_guard<std::mutex> lock(mutex_);
          rec->wire.state = "cancelled";
        }
        tx::json::Value ev = tx::json::Value::object();
        ev["type"] = "job.cancelled";
        ev["jobId"] = rec->wire.job_id;
        events_.broadcast(ev);
        return;
      }

      if (!res) {
        {
          std::lock_guard<std::mutex> lock(mutex_);
          rec->wire.state = "failed";
          rec->wire.error_code = res.error().code;
          rec->wire.error_message = res.error().message;
        }
        tx::json::Value ev = tx::json::Value::object();
        ev["type"] = "job.failed";
        ev["jobId"] = rec->wire.job_id;
        tx::json::Value err = tx::json::Value::object();
        err["code"] = res.error().code;
        err["message"] = res.error().message;
        ev["error"] = std::move(err);
        events_.broadcast(ev);
        return;
      }

      {
        std::lock_guard<std::mutex> lock(mutex_);
        rec->wire.state = "done";
        rec->wire.progress = 1.0;
        rec->wire.stage = "done";
        store_result_locked(rec->wire.job_id, std::move(res.value()));
      }
      tx::json::Value ev = tx::json::Value::object();
      ev["type"] = "job.done";
      ev["jobId"] = rec->wire.job_id;
      events_.broadcast(ev);
    } catch (const std::exception& e) {
      tx::log::error("[" + rec->wire.job_id + "] Job exception: " + e.what());
      {
        std::lock_guard<std::mutex> lock(mutex_);
        rec->wire.state = "failed";
        rec->wire.error_code = "INTERNAL";
        rec->wire.error_message = e.what();
      }
      tx::json::Value ev = tx::json::Value::object();
      ev["type"] = "job.failed";
      ev["jobId"] = rec->wire.job_id;
      tx::json::Value err = tx::json::Value::object();
      err["code"] = "INTERNAL";
      err["message"] = e.what();
      ev["error"] = std::move(err);
      events_.broadcast(ev);
    }
  };

  if (queue == JobQueue::Heavy) heavy_pool_.submit(std::move(runner));
  else light_pool_.submit(std::move(runner));
  return id;
}

std::optional<api::JobStatusWire> JobScheduler::status(const std::string& job_id) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = jobs_.find(job_id);
  if (it == jobs_.end()) return std::nullopt;
  return it->second->wire;
}

JobScheduler::ResultLookup JobScheduler::get_result(const std::string& job_id, tx::json::Value& out) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = jobs_.find(job_id);
  if (it == jobs_.end()) return ResultLookup::NotFound;
  if (it->second->wire.state != "done") return ResultLookup::NotReady;

  prune_lru_locked(tx::monotonic_ms());
  for (const auto& e : lru_) {
    if (e.job_id == job_id) {
      out = e.data;
      return ResultLookup::Ok;
    }
  }
  return ResultLookup::NotFound;
}

bool JobScheduler::cancel(const std::string& job_id) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = jobs_.find(job_id);
  if (it == jobs_.end()) return false;
  it->second->cancel.cancel();
  return true;
}

void JobScheduler::shutdown() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    for (auto& [_, rec] : jobs_) rec->cancel.cancel();
  }
  heavy_pool_.shutdown();
  light_pool_.shutdown();
}

void JobScheduler::store_result_locked(const std::string& job_id, tx::json::Value data) {
  const int64_t now = tx::monotonic_ms();
  prune_lru_locked(now);
  lru_.push_back(LruEntry{job_id, now, std::move(data)});
  while (lru_.size() > kMaxLruEntries) lru_.pop_front();
}

void JobScheduler::prune_lru_locked(int64_t now_ms) const {
  while (!lru_.empty() && (now_ms - lru_.front().stored_ms) > kResultTtlMs) {
    lru_.pop_front();
  }
}

} // namespace tx::helper
