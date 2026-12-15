// spec: NATIVE_STACK §4.5, §11, BUILD_AND_INSTALL §6
#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::stt {

struct ManifestModel {
  std::string id;
  std::string file;
  std::string url;
  std::string sha256;
  uint64_t size_bytes = 0;
  std::string license;
  bool ship = true;
  std::string role; // fast | precise | vad | dev
};

struct ModelStatus {
  std::string id;
  std::string file;
  uint64_t size_bytes = 0;
  bool present = false;
  std::string verified = "false"; // "true" | "false" | "unknown-hash"
  std::optional<std::filesystem::path> path;
};

class ModelRegistry {
public:
  ModelRegistry(std::filesystem::path user_models_dir,
                std::filesystem::path bundled_models_dir = {});

  static Result<std::vector<ManifestModel>> parse_manifest_json(std::string_view json_text);
  static const std::vector<ManifestModel>& embedded_manifest();

  [[nodiscard]] std::optional<ManifestModel> find_by_id(std::string_view id) const;
  [[nodiscard]] std::optional<ManifestModel> find_by_role(std::string_view role) const;

  // Searches user_models_dir first, then bundled_models_dir (read-only Full flavour).
  [[nodiscard]] std::optional<std::filesystem::path> resolve_existing(const ManifestModel& m) const;
  [[nodiscard]] std::filesystem::path user_target_path(const ManifestModel& m) const;

  std::vector<ModelStatus> scan(bool include_dev = false, bool verify_hash = false) const;
  Result<ModelStatus> import_model(std::string_view id, const std::filesystem::path& source_path) const;
  Result<void> remove_model(std::string_view id) const;

private:
  std::filesystem::path user_dir_;
  std::filesystem::path bundled_dir_;
  std::vector<ManifestModel> models_;
};

} // namespace tx::stt
