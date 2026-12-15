// spec: NATIVE_STACK §9.4, PLAN §1.6
#pragma once

#include <filesystem>
#include <string>
#include <string_view>

namespace tx::log {

enum class Level {
  Debug = 0,
  Info = 1,
  Warn = 2,
  Error = 3,
};

struct Config {
  Level level = Level::Info;
  std::filesystem::path logs_dir;
  std::string file_prefix = "helper";
  bool log_to_stderr = false;
  int retention_days = 7;
};

void init(const Config& cfg);
void set_level(Level level);
Level level();
Level parse_level(std::string_view s);
bool content_logging_enabled();

void write(Level lvl, std::string_view message);
void debug(std::string_view message);
void info(std::string_view message);
void warn(std::string_view message);
void error(std::string_view message);

} // namespace tx::log
