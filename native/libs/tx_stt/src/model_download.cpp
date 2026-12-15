// spec: NATIVE_STACK §4.5 (Resumable HTTPS model download with SHA-256 verification)
#include "tx/stt/model_download.hpp"

#include <fstream>

#include "tx/base/crypto.hpp"
#include "tx/base/fs.hpp"
#include "tx/base/log.hpp"
#include "tx/base/strings.hpp"
#include "tx/net/http_client.hpp"

namespace tx::stt {

Result<ModelStatus> download_model(const ModelRegistry& registry,
                                   std::string_view model_id,
                                   const std::function<void(DownloadProgress)>& on_progress,
                                   const CancelToken& cancel) {
  auto m = registry.find_by_id(model_id);
  if (!m) return make_error("NOT_FOUND", "Unknown model id");
  if (!tx::net::is_https_url(m->url)) {
    return make_error("FORBIDDEN", "Model URL must use https://");
  }

  const auto final_path = registry.user_target_path(*m);
  auto dir_res = tx::fs::ensure_dir(final_path.parent_path());
  if (!dir_res) return dir_res.error();

  const auto part_path = final_path.parent_path() / tx::path_from_utf8(m->file + ".part");
  std::error_code ec;
  uint64_t existing_bytes = 0;
  if (std::filesystem::is_regular_file(part_path, ec)) {
    existing_bytes = std::filesystem::file_size(part_path, ec);
    // Avoid HTTP 416 or stale oversized .part files
    if (m->size_bytes > 0 && existing_bytes >= m->size_bytes) {
      std::filesystem::remove(part_path, ec);
      existing_bytes = 0;
    }
  }

  auto run_attempt = [&](uint64_t resume_from) -> Result<tx::net::DownloadSummary> {
    std::ofstream out;
    uint64_t downloaded = resume_from;
    uint64_t expected_total = m->size_bytes;

    tx::net::DownloadOptions opts;
    opts.url = m->url;
    opts.resume_from_byte = resume_from;
#ifdef TEXTHER_VERSION
    opts.user_agent = std::string("TextherHelper/") + TEXTHER_VERSION;
#else
    opts.user_agent = "TextherHelper/0.1.0";
#endif
    opts.on_response = [&](int status_code, uint64_t content_length) -> Result<void> {
      const bool append = (status_code == 206 && resume_from > 0);
      out.open(part_path, append ? (std::ios::binary | std::ios::app)
                                 : (std::ios::binary | std::ios::trunc));
      if (!out.is_open()) {
        return make_error("INTERNAL", "Failed to open .part file for writing");
      }
      downloaded = append ? resume_from : 0;
      if (content_length > 0) {
        if (append) {
          expected_total = resume_from + content_length;
        } else if (expected_total == 0 || !m->ship) {
          expected_total = content_length;
        }
      }
      return ok();
    };

    auto dl_res = tx::net::https_download_stream(
        opts,
        [&](std::span<const uint8_t> chunk) -> Result<void> {
          if (!out.is_open()) {
            out.open(part_path, std::ios::binary | std::ios::trunc);
            if (!out.is_open()) return make_error("INTERNAL", "Failed to open .part file for writing");
            downloaded = 0;
          }
          out.write(reinterpret_cast<const char*>(chunk.data()), static_cast<std::streamsize>(chunk.size()));
          if (!out.good()) return make_error("INTERNAL", "Disk write failed while downloading model");
          downloaded += chunk.size();
          if (on_progress) {
            const uint64_t denom = expected_total > 0 ? expected_total : downloaded;
            const float frac = denom > 0 ? std::min(1.0f, static_cast<float>(downloaded) / static_cast<float>(denom)) : 0.0f;
            on_progress(DownloadProgress{downloaded, expected_total, frac});
          }
          return ok();
        },
        cancel);

    if (out.is_open()) {
      out.flush();
      out.close();
    }

    if (!dl_res) {
      if (downloaded == 0) std::filesystem::remove(part_path, ec);
    }
    return dl_res;
  };

  auto dl_res = run_attempt(existing_bytes);
  if (!dl_res && dl_res.error().code == "RANGE_NOT_SATISFIABLE" && existing_bytes > 0) {
    std::filesystem::remove(part_path, ec);
    dl_res = run_attempt(0);
  }
  if (!dl_res) {
    return dl_res.error();
  }

  const uint64_t actual_size = std::filesystem::file_size(part_path, ec);
  if (m->ship && m->size_bytes > 0 && actual_size != m->size_bytes) {
    std::filesystem::remove(part_path, ec);
    return make_error("INTERNAL", "Downloaded model size mismatch");
  }

  std::string verified = "unknown-hash";
  if (!m->sha256.empty()) {
    if (on_progress) {
      on_progress(DownloadProgress{actual_size, m->size_bytes > 0 ? m->size_bytes : actual_size, 1.0f, "verifying"});
    }
    auto hash_res = tx::fs::sha256_file(part_path);
    if (!hash_res) {
      std::filesystem::remove(part_path, ec);
      return hash_res.error();
    }
    if (tx::to_lower_ascii(hash_res.value()) != tx::to_lower_ascii(m->sha256)) {
      std::filesystem::remove(part_path, ec);
      return make_error("INTERNAL", "Downloaded model SHA-256 verification failed");
    }
    verified = "true";
  }

  std::filesystem::rename(part_path, final_path, ec);
  if (ec) {
    return make_error("INTERNAL", "Failed renaming verified model file: " + ec.message());
  }

  tx::log::info("Model downloaded and stored: " + m->id + " verified=" + verified);
  ModelStatus st;
  st.id = m->id;
  st.file = m->file;
  st.present = true;
  st.path = final_path;
  st.size_bytes = actual_size;
  st.verified = verified;
  return st;
}

} // namespace tx::stt
