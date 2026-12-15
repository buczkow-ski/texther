// spec: NATIVE_STACK §7, ARCHITECTURE §4.4-§4.5
#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace tx::platform {

struct HotkeyBinding {
  std::string id;
  std::string accelerator;
  std::string scope = "premiere-foreground"; // adobe-foreground | premiere-foreground | global
};

struct HotkeyFailure {
  std::string id;
  std::string reason;
};

struct HotkeyRegistrationResult {
  std::vector<std::string> registered;
  std::vector<HotkeyFailure> failed;
};

class HotkeyManager {
public:
  HotkeyManager();
  ~HotkeyManager();

  HotkeyManager(const HotkeyManager&) = delete;
  HotkeyManager& operator=(const HotkeyManager&) = delete;

  void start(std::function<void(const std::string& id)> on_trigger);
  void stop();
  HotkeyRegistrationResult set_bindings(const std::vector<HotkeyBinding>& bindings);
  void update_foreground_app(const std::string& adobe_app_id);

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

} // namespace tx::platform
