// spec: NATIVE_STACK §7, ARCHITECTURE §6, BUILD_AND_INSTALL §6
#include "tx/platform/paths.hpp"

#import <Foundation/Foundation.h>

#include "tx/platform/process.hpp"

namespace tx::platform {

namespace {
std::filesystem::path ns_dir(NSSearchPathDirectory d) {
  @autoreleasepool {
    NSArray<NSURL*>* urls = [[NSFileManager defaultManager] URLsForDirectory:d inDomains:NSUserDomainMask];
    if (urls.count > 0) {
      return std::filesystem::path(urls[0].path.UTF8String);
    }
    return std::filesystem::path(NSHomeDirectory().UTF8String);
  }
}
} // namespace

std::filesystem::path resolve_extension_root(const std::filesystem::path& exe_dir) {
  // Layout: <extRoot>/bin/macos/TextherHelper.app/Contents/MacOS -> 5 parents up
  auto p = exe_dir;
  for (int i = 0; i < 5; ++i) {
    if (p.has_parent_path()) p = p.parent_path();
  }
  return p;
}

AppPaths resolve_app_paths(const std::optional<std::filesystem::path>& data_dir_override) {
  @autoreleasepool {
    const auto app_support = ns_dir(NSApplicationSupportDirectory) / "Texther";
    const auto caches = ns_dir(NSCachesDirectory) / "Texther";
    const auto logs = std::filesystem::path(NSHomeDirectory().UTF8String) / "Library" / "Logs" / "Texther";

    AppPaths out;
    out.data_dir = data_dir_override.value_or(app_support);
    out.models_dir = data_dir_override ? (*data_dir_override / "models") : (app_support / "models");
    out.cache_dir = data_dir_override ? (*data_dir_override / "cache") : caches;
    out.logs_dir = data_dir_override ? (*data_dir_override / "logs") : logs;
    out.run_dir = out.data_dir / "run";
    out.bundled_models_dir = resolve_extension_root(executable_dir()) / "models";
    return out;
  }
}

} // namespace tx::platform
