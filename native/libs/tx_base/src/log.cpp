// spec: NATIVE_STACK §9.4, PLAN §1.6
#include "tx/base/log.hpp"

#include <atomic>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <thread>

#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"

namespace tx::log {

namespace {
std::mutex g_mutex;
Config g_cfg;
std::atomic<int> g_level{static_cast<int>(Level::Info)};
std::string g_current_day;
std::ofstream g_file;

const char* level_name(Level lvl) {
  switch (lvl) {
    case Level::Debug: return "DEBUG";
    case Level::Info: return "INFO";
    case Level::Warn: return "WARN";
    case Level::Error: return "ERROR";
  }
  return "INFO";
}

void prune_old_logs_locked() {
  if (g_cfg.logs_dir.empty() || g_cfg.retention_days <= 0) return;
  std::error_code ec;
  const auto now = std::filesystem::file_time_type::clock::now();
  const auto cutoff = now - std::chrono::hours(24 * g_cfg.retention_days);
  for (const auto& entry : std::filesystem::directory_iterator(g_cfg.logs_dir, ec)) {
    if (!entry.is_regular_file(ec)) continue;
    const auto name = path_to_utf8(entry.path().filename());
    if (!starts_with(name, g_cfg.file_prefix + "-") || !ends_with(name, ".log")) continue;
    const auto mtime = entry.last_write_time(ec);
    if (!ec && mtime < cutoff) {
      std::filesystem::remove(entry.path(), ec);
    }
  }
}

void ensure_file_locked() {
  if (g_cfg.logs_dir.empty()) return;
  const std::string day = today_yyyymmdd_utc();
  if (day == g_current_day && g_file.is_open()) return;
  std::error_code ec;
  std::filesystem::create_directories(g_cfg.logs_dir, ec);
  if (g_file.is_open()) g_file.close();
  g_current_day = day;
  const auto file_path = g_cfg.logs_dir / (g_cfg.file_prefix + "-" + day + ".log");
  g_file.open(file_path, std::ios::app | std::ios::binary);
  prune_old_logs_locked();
}
} // namespace

void init(const Config& cfg) {
  std::lock_guard<std::mutex> lock(g_mutex);
  g_cfg = cfg;
  g_level.store(static_cast<int>(cfg.level), std::memory_order_relaxed);
  g_current_day.clear();
  if (g_file.is_open()) g_file.close();
  ensure_file_locked();
}

void set_level(Level lvl) {
  g_level.store(static_cast<int>(lvl), std::memory_order_relaxed);
}

Level level() {
  return static_cast<Level>(g_level.load(std::memory_order_relaxed));
}

Level parse_level(std::string_view s) {
  const auto low = to_lower_ascii(s);
  if (low == "debug") return Level::Debug;
  if (low == "warn" || low == "warning") return Level::Warn;
  if (low == "error") return Level::Error;
  return Level::Info;
}

bool content_logging_enabled() {
  if (level() != Level::Debug) return false;
  const char* env = std::getenv("TEXTHER_LOG_CONTENT");
  return env != nullptr && std::string_view(env) == "1";
}

void write(Level lvl, std::string_view message) {
  if (static_cast<int>(lvl) < g_level.load(std::memory_order_relaxed)) return;

  std::ostringstream tid;
  tid << std::this_thread::get_id();
  const std::string line =
      now_iso8601_utc() + " " + level_name(lvl) + " [" + tid.str() + "] " + std::string(message) + "\n";

  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_cfg.log_to_stderr) {
    std::cerr.write(line.data(), static_cast<std::streamsize>(line.size()));
    std::cerr.flush();
  }
  ensure_file_locked();
  if (g_file.is_open()) {
    g_file.write(line.data(), static_cast<std::streamsize>(line.size()));
    g_file.flush();
  }
}

void debug(std::string_view message) { write(Level::Debug, message); }
void info(std::string_view message) { write(Level::Info, message); }
void warn(std::string_view message) { write(Level::Warn, message); }
void error(std::string_view message) { write(Level::Error, message); }

} // namespace tx::log
