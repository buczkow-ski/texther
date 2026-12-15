// spec: NATIVE_STACK §7, ARCHITECTURE §6, BUILD_AND_INSTALL §6
#include "tx/platform/paths.hpp"

#include <cstdlib>

#include "tx/base/strings.hpp"
#include "tx/platform/process.hpp"

#ifdef _WIN32
#include <windows.h>
#include <shlobj.h>
#endif

namespace tx::platform {

namespace {
#ifdef _WIN32
std::filesystem::path known_folder(REFKNOWNFOLDERID id, const char* env_fallback) {
  PWSTR wpath = nullptr;
  if (SUCCEEDED(SHGetKnownFolderPath(id, KF_FLAG_CREATE, nullptr, &wpath)) && wpath) {
    std::filesystem::path p(wpath);
    CoTaskMemFree(wpath);
    return p;
  }
  if (const char* env = std::getenv(env_fallback)) return tx::path_from_utf8(env);
  return std::filesystem::temp_directory_path();
}
#endif
} // namespace

std::filesystem::path resolve_extension_root(const std::filesystem::path& exe_dir) {
  // Layout: <extRoot>/bin/win-x64/TextherHelper.exe -> ../..
  if (exe_dir.has_parent_path() && exe_dir.parent_path().has_parent_path()) {
    return exe_dir.parent_path().parent_path();
  }
  return exe_dir;
}

AppPaths resolve_app_paths(const std::optional<std::filesystem::path>& data_dir_override) {
  AppPaths out;
#ifdef _WIN32
  const auto roaming = known_folder(FOLDERID_RoamingAppData, "APPDATA");
  const auto local = known_folder(FOLDERID_LocalAppData, "LOCALAPPDATA");
  const auto default_roaming = roaming / L"Texther";
  out.data_dir = data_dir_override.value_or(default_roaming);

  // Keep models/cache/logs in %LOCALAPPDATA%\Texther when --data-dir is unset OR matches
  // the default %APPDATA%\Texther directory so CEP and CLI/MCP share one models directory.
  bool custom_override = false;
  if (data_dir_override.has_value()) {
    auto normalize_cmp = [](const std::filesystem::path& p) {
      std::string s = tx::to_lower_ascii(tx::path_to_utf8(p.lexically_normal()));
      for (char& c : s) {
        if (c == '/') c = '\\';
      }
      while (!s.empty() && s.back() == '\\') s.pop_back();
      return s;
    };
    custom_override = (normalize_cmp(*data_dir_override) != normalize_cmp(default_roaming));
  }

  out.models_dir = custom_override ? (*data_dir_override / L"models") : (local / L"Texther" / L"models");
  out.cache_dir = custom_override ? (*data_dir_override / L"cache") : (local / L"Texther" / L"cache");
  out.logs_dir = custom_override ? (*data_dir_override / L"logs") : (local / L"Texther" / L"logs");
  out.run_dir = out.data_dir / L"run";
  out.bundled_models_dir = resolve_extension_root(executable_dir()) / L"models";
#else
  const auto base = data_dir_override.value_or(std::filesystem::temp_directory_path() / "Texther");
  out.data_dir = base;
  out.models_dir = base / "models";
  out.cache_dir = base / "cache";
  out.logs_dir = base / "logs";
  out.run_dir = base / "run";
  out.bundled_models_dir = resolve_extension_root(executable_dir()) / "models";
#endif
  return out;
}

} // namespace tx::platform
