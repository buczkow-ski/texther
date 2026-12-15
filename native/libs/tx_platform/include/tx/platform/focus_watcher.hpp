// spec: NATIVE_STACK §7, ARCHITECTURE §4.5
#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>

namespace tx::platform {

struct FocusInfo {
  std::string app = "other"; // AdobeAppId | "other"
  std::string process_name;
  uint32_t pid = 0;
  std::optional<std::string> title;
  std::string since;
  double idle_sec = 0.0;
};

FocusInfo query_current_focus();
double query_idle_seconds();

class FocusWatcher {
public:
  FocusWatcher();
  ~FocusWatcher();

  FocusWatcher(const FocusWatcher&) = delete;
  FocusWatcher& operator=(const FocusWatcher&) = delete;

  void start(std::function<void(const FocusInfo&)> on_change);
  void stop();
  [[nodiscard]] FocusInfo current() const;

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

} // namespace tx::platform
