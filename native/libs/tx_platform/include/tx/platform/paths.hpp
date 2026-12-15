// spec: NATIVE_STACK §7, ARCHITECTURE §6
#pragma once

#include <filesystem>
#include <optional>

namespace tx::platform {

struct AppPaths {
  std::filesystem::path data_dir;
  std::filesystem::path models_dir;
  std::filesystem::path bundled_models_dir;
  std::filesystem::path cache_dir;
  std::filesystem::path logs_dir;
  std::filesystem::path run_dir;
};

AppPaths resolve_app_paths(const std::optional<std::filesystem::path>& data_dir_override = std::nullopt);
std::filesystem::path resolve_extension_root(const std::filesystem::path& exe_dir);

} // namespace tx::platform
