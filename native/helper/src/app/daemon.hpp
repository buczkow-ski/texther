// spec: NATIVE_STACK §9.1-§9.4, ARCHITECTURE §4.1-§4.2
#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>

namespace tx::helper {

struct DaemonOptions {
  uint32_t parent_pid = 0;
  std::optional<std::filesystem::path> data_dir;
  bool resident = false;
  std::string log_level = "info";
  uint16_t port = 0;
};

// Runs the TextherHelper daemon until shutdown/parent exit.
// Exit codes: 0 ok, 1 error, 3 already running.
int run_daemon(const DaemonOptions& opts);

} // namespace tx::helper
