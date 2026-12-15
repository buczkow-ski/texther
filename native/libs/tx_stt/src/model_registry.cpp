// spec: NATIVE_STACK §4.5, §11, BUILD_AND_INSTALL §6
#include "tx/stt/model_registry.hpp"

#include <fstream>

#include "tx/base/fs.hpp"
#include "tx/base/json.hpp"
#include "tx/base/strings.hpp"

namespace tx::stt {

namespace {

constexpr const char* kEmbeddedManifestJson =
#if defined(TX_HAVE_EMBEDDED_MANIFEST)
#include "models_manifest.inc"
#else
    R"({"version":1,"models":[]})"
#endif
    ;

} // namespace

ModelRegistry::ModelRegistry(std::filesystem::path user_models_dir,
                             std::filesystem::path bundled_models_dir)
    : user_dir_(std::move(user_models_dir)),
      bundled_dir_(std::move(bundled_models_dir)),
      models_(embedded_manifest()) {}

Result<std::vector<ManifestModel>> ModelRegistry::parse_manifest_json(std::string_view json_text) {
  auto parsed = tx::json::parse(json_text);
  if (!parsed) return parsed.error();
  if (!parsed.value().is_object()) return make_error("BAD_REQUEST", "Manifest root must be object");
  const auto* arr = parsed.value().find("models");
  if (!arr || !arr->is_array()) return make_error("BAD_REQUEST", "Manifest missing models array");

  std::vector<ManifestModel> out;
  for (const auto& item : arr->as_array()) {
    if (!item.is_object()) continue;
    ManifestModel m;
    if (auto* v = item.find("id")) m.id = v->as_string_or("");
    if (auto* v = item.find("file")) m.file = v->as_string_or("");
    if (auto* v = item.find("url")) m.url = v->as_string_or("");
    if (auto* v = item.find("sha256")) m.sha256 = v->as_string_or("");
    if (auto* v = item.find("sizeBytes")) m.size_bytes = static_cast<uint64_t>(std::max<int64_t>(0, v->as_int(0)));
    if (auto* v = item.find("license")) m.license = v->as_string_or("MIT");
    if (auto* v = item.find("ship")) m.ship = v->as_bool(true);
    if (auto* v = item.find("role")) m.role = v->as_string_or("");
    if (!m.id.empty() && !m.file.empty()) out.push_back(std::move(m));
  }
  return out;
}

const std::vector<ManifestModel>& ModelRegistry::embedded_manifest() {
  static const std::vector<ManifestModel> manifest = []() {
    auto res = parse_manifest_json(kEmbeddedManifestJson);
    return res ? res.value() : std::vector<ManifestModel>{};
  }();
  return manifest;
}

std::optional<ManifestModel> ModelRegistry::find_by_id(std::string_view id) const {
  for (const auto& m : models_) {
    if (m.id == id) return m;
  }
  return std::nullopt;
}

std::optional<ManifestModel> ModelRegistry::find_by_role(std::string_view role) const {
  auto matches_role = [](std::string_view actual, std::string_view wanted) {
    if (actual == wanted) return true;
    if (wanted == "fast" && actual == "stt-fast") return true;
    if (wanted == "precise" && actual == "stt-precise") return true;
    if (wanted == "dev" && actual == "stt-test") return true;
    return false;
  };
  for (const auto& m : models_) {
    if (matches_role(m.role, role)) return m;
  }
  return std::nullopt;
}

std::filesystem::path ModelRegistry::user_target_path(const ManifestModel& m) const {
  return user_dir_ / tx::path_from_utf8(m.file);
}

std::optional<std::filesystem::path> ModelRegistry::resolve_existing(const ManifestModel& m) const {
  const auto user_p = user_target_path(m);
  std::error_code ec;
  if (std::filesystem::is_regular_file(user_p, ec)) return user_p;
  if (!bundled_dir_.empty()) {
    const auto bundled_p = bundled_dir_ / tx::path_from_utf8(m.file);
    if (std::filesystem::is_regular_file(bundled_p, ec)) return bundled_p;
  }
  return std::nullopt;
}

std::vector<ModelStatus> ModelRegistry::scan(bool include_dev, bool verify_hash) const {
  std::vector<ModelStatus> out;
  for (const auto& m : models_) {
    if (!include_dev && !m.ship) continue;
    ModelStatus st;
    st.id = m.id;
    st.file = m.file;
    st.size_bytes = m.size_bytes;
    if (auto p = resolve_existing(m)) {
      st.present = true;
      st.path = *p;
      std::error_code ec;
      const auto fsz = std::filesystem::file_size(*p, ec);
      if (!ec) st.size_bytes = fsz;
      if (m.sha256.empty()) {
        st.verified = "unknown-hash";
      } else if (!verify_hash) {
        // Fast check for GET /v1/models (downloads/imports already SHA-256 verify before atomic rename)
        st.verified = (!m.ship || m.size_bytes == 0 || (!ec && fsz == m.size_bytes)) ? "true" : "false";
      } else {
        auto digest = tx::fs::sha256_file(*p);
        st.verified = (digest && tx::to_lower_ascii(digest.value()) == tx::to_lower_ascii(m.sha256)) ? "true" : "false";
      }
    } else {
      st.present = false;
      st.verified = m.sha256.empty() ? "unknown-hash" : "false";
    }
    out.push_back(std::move(st));
  }
  return out;
}

Result<ModelStatus> ModelRegistry::import_model(std::string_view id, const std::filesystem::path& source_path) const {
  auto m = find_by_id(id);
  if (!m) return make_error("NOT_FOUND", "Unknown model id");
  std::error_code ec;
  if (!std::filesystem::is_regular_file(source_path, ec)) {
    return make_error("NOT_FOUND", "Source model file does not exist");
  }
  auto d = tx::fs::ensure_dir(user_dir_);
  if (!d) return d.error();

  const auto dst = user_target_path(*m);
  const auto tmp = dst.parent_path() / tx::path_from_utf8(m->file + ".import.part");
  std::filesystem::copy_file(source_path, tmp, std::filesystem::copy_options::overwrite_existing, ec);
  if (ec) return make_error("INTERNAL", "Failed copying model file: " + ec.message());

  auto digest = tx::fs::sha256_file(tmp);
  if (!digest) {
    std::filesystem::remove(tmp, ec);
    return digest.error();
  }

  std::string verified = "unknown-hash";
  if (!m->sha256.empty()) {
    if (tx::to_lower_ascii(digest.value()) != tx::to_lower_ascii(m->sha256)) {
      std::filesystem::remove(tmp, ec);
      return make_error("BAD_REQUEST", "Imported model SHA-256 hash mismatch");
    }
    verified = "true";
  }

  std::filesystem::rename(tmp, dst, ec);
  if (ec) {
    std::filesystem::remove(tmp, ec);
    return make_error("INTERNAL", "Failed finalizing imported model: " + ec.message());
  }

  ModelStatus st;
  st.id = m->id;
  st.file = m->file;
  st.present = true;
  st.path = dst;
  st.size_bytes = std::filesystem::file_size(dst, ec);
  st.verified = verified;
  return st;
}

Result<void> ModelRegistry::remove_model(std::string_view id) const {
  auto m = find_by_id(id);
  if (!m) return make_error("NOT_FOUND", "Unknown model id");
  std::error_code ec;
  const auto target = user_target_path(*m);
  if (std::filesystem::exists(target, ec)) {
    std::filesystem::remove(target, ec);
    if (ec) return make_error("INTERNAL", "Failed removing model file: " + ec.message());
  }
  std::error_code part_ec;
  std::filesystem::remove(target.parent_path() / tx::path_from_utf8(m->file + ".part"), part_ec);
  std::filesystem::remove(target.parent_path() / tx::path_from_utf8(m->file + ".import.part"), part_ec);
  return ok();
}

} // namespace tx::stt
