// spec: ARCHITECTURE §4.4, NATIVE_STACK §8.3, §9.2
#include "api/routes.hpp"

#include <algorithm>
#include <chrono>

#include "app/jobs/jobs.hpp"
#include "tx/audio/decoder.hpp"
#include "tx/base/fs.hpp"
#include "tx/base/json.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"
#include "tx/base/uuid.hpp"
#include "tx/image/png_codec.hpp"
#include "tx/platform/accelerator.hpp"
#include "tx/platform/adobe_apps.hpp"
#include "tx/platform/clipboard.hpp"
#include "tx/platform/keystroke.hpp"
#include "tx/platform/permissions.hpp"
#include "tx/platform/uri_scheme.hpp"
#include "tx/video/frame_source.hpp"
#include "tx/vision/image.hpp"
#include "tx/vision/resize.hpp"

namespace tx::helper::api {

namespace {

// Control surface bridge state (NATIVE_STACK §8.3)
struct CsPending {
  std::mutex m;
  std::condition_variable cv;
  bool done = false;
  bool ok = false;
  std::string error;
  std::vector<std::string> commands;
};

struct CsState {
  std::mutex m;
  std::condition_variable poll_cv;
  bool shutting_down = false;
  int64_t last_poll_ms = 0;
  std::vector<std::string> known_commands;
  std::deque<tx::json::Value> outgoing;
  std::map<std::string, std::shared_ptr<CsPending>> pending;
};

struct ActiveDownloads {
  std::mutex m;
  std::map<std::string, std::string> job_by_model;
};

struct FontsCache {
  std::mutex m;
  int64_t fetched_ms = 0;
  std::vector<tx::platform::FontFamily> families;
};

struct KeystrokeLimiter {
  std::mutex m;
  std::deque<int64_t> timestamps; // 20/s sliding window per ARCHITECTURE §4.2
  bool allow() {
    std::lock_guard<std::mutex> lock(m);
    const int64_t now = tx::monotonic_ms();
    while (!timestamps.empty() && (now - timestamps.front()) > 1000) {
      timestamps.pop_front();
    }
    if (timestamps.size() >= 20) return false;
    timestamps.push_back(now);
    return true;
  }
};

Result<tx::json::Value> parse_json_body(const tx::net::HttpRequest& req) {
  if (req.body.empty()) return tx::json::Value::object();
  return tx::json::parse(req.body);
}

} // namespace

tx::net::Router build_router(RouteContext& ctx) {
  tx::net::Router r;
  auto cs = std::make_shared<CsState>();
  auto active_downloads = std::make_shared<ActiveDownloads>();
  auto fonts_cache = std::make_shared<FontsCache>();
  auto limiter = std::make_shared<KeystrokeLimiter>();

  ctx.wake_shutdown = [cs]() {
    std::vector<std::shared_ptr<CsPending>> pending_copy;
    {
      std::lock_guard<std::mutex> lock(cs->m);
      cs->shutting_down = true;
      for (const auto& [_, p] : cs->pending) pending_copy.push_back(p);
    }
    cs->poll_cv.notify_all();
    for (const auto& p : pending_copy) {
      std::lock_guard<std::mutex> lk(p->m);
      p->done = true;
      p->ok = false;
      p->error = "Server shutting down";
      p->cv.notify_all();
    }
  };

  // ── Core lifecycle ────────────────────────────────────────────────────────
  r.add("GET", "/v1/ping", [](const tx::net::HttpRequest&) {
    tx::json::Value o = tx::json::Value::object();
    o["ok"] = true;
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("GET", "/v1/health", [&ctx](const tx::net::HttpRequest&) {
    return tx::net::HttpResponse::json(200, to_json(ctx.get_health()));
  });

  r.add("POST", "/v1/shutdown", [&ctx](const tx::net::HttpRequest&) {
    if (ctx.request_shutdown) ctx.request_shutdown();
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  // ── Models ────────────────────────────────────────────────────────────────
  r.add("GET", "/v1/models", [&ctx](const tx::net::HttpRequest&) {
    tx::json::Value arr = tx::json::Value::array();
    for (const auto& m : ctx.models.scan(false)) arr.as_array().push_back(to_json(m));
    return tx::net::HttpResponse::json(200, arr);
  });

  r.add("POST", "/v1/models/download", [&ctx, active_downloads](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string id = body.value().find("id") ? body.value().find("id")->as_string_or("") : "";
    if (id.empty()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing model id");

    {
      std::lock_guard<std::mutex> lock(active_downloads->m);
      auto it = active_downloads->job_by_model.find(id);
      if (it != active_downloads->job_by_model.end()) {
        if (auto st = ctx.scheduler.status(it->second);
            st && (st->state == "queued" || st->state == "running")) {
          tx::json::Value o = tx::json::Value::object();
          o["jobId"] = it->second;
          return tx::net::HttpResponse::json(202, o);
        }
        active_downloads->job_by_model.erase(it);
      }
      const std::string jid = ctx.scheduler.enqueue(
          "model_download", JobQueue::Heavy, [&ctx, active_downloads, id](JobContext& jc) {
            struct Cleanup {
              std::shared_ptr<ActiveDownloads> ad;
              std::string model_id;
              ~Cleanup() {
                std::lock_guard<std::mutex> lk(ad->m);
                ad->job_by_model.erase(model_id);
              }
            } cleanup{active_downloads, id};
            return jobs::run_model_download(id, ctx.models, jc);
          });
      active_downloads->job_by_model[id] = jid;
      tx::json::Value o = tx::json::Value::object();
      o["jobId"] = jid;
      return tx::net::HttpResponse::json(202, o);
    }
  });

  r.add("POST", "/v1/models/import", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string id = body.value().find("id") ? body.value().find("id")->as_string_or("") : "";
    const std::string raw_path = body.value().find("path") ? body.value().find("path")->as_string_or("") : "";
    auto path = tx::fs::validate_payload_path(raw_path);
    if (!path) return tx::net::HttpResponse::error(400, path.error().code, path.error().message);
    auto st = ctx.models.import_model(id, path.value());
    if (!st) return tx::net::HttpResponse::error(400, st.error().code, st.error().message);
    return tx::net::HttpResponse::json(200, to_json(st.value()));
  });

  r.add("DELETE", "/v1/models/{id}", [&ctx](const tx::net::HttpRequest& req) {
    const auto it = req.params.find("id");
    if (it == req.params.end()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing id");
    auto res = ctx.models.remove_model(it->second);
    if (!res) return tx::net::HttpResponse::error(404, res.error().code, res.error().message);
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  // ── Media probe & single source frame ─────────────────────────────────────
  r.add("POST", "/v1/media/probe", [](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string raw_path = body.value().find("path") ? body.value().find("path")->as_string_or("") : "";
    auto path = tx::fs::validate_payload_path(raw_path);
    if (!path) return tx::net::HttpResponse::error(400, path.error().code, path.error().message);

    tx::json::Value out = tx::json::Value::object();
    tx::json::Value streams = tx::json::Value::array();
    double duration = 0.0;
    std::string dec_by = "none";

    if (auto adec = tx::audio::open_best_decoder(path.value())) {
      const auto& ai = adec.value()->info();
      duration = std::max(duration, ai.duration_sec);
      dec_by = ai.decoder_name;
      tx::json::Value s = tx::json::Value::object();
      s["kind"] = "audio";
      s["sampleRate"] = ai.sample_rate;
      s["channels"] = ai.channels;
      s["codec"] = ai.codec;
      streams.as_array().push_back(std::move(s));
    }
    if (auto vsrc = tx::video::create_platform_frame_source()) {
      if (auto vi = vsrc->open(path.value())) {
        duration = std::max(duration, vi.value().duration_sec);
        dec_by = vi.value().decoder_name;
        tx::json::Value s = tx::json::Value::object();
        s["kind"] = "video";
        s["width"] = vi.value().width;
        s["height"] = vi.value().height;
        s["fps"] = vi.value().fps;
        streams.as_array().push_back(std::move(s));
      }
    }
    if (streams.as_array().empty()) {
      return tx::net::HttpResponse::error(422, "DECODE_FAILED", "Could not decode media file");
    }
    out["durationSec"] = duration;
    out["decodableBy"] = dec_by;
    out["streams"] = std::move(streams);
    return tx::net::HttpResponse::json(200, out);
  });

  r.add("POST", "/v1/media/frame", [](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    auto src_path = tx::fs::validate_payload_path(body.value().find("path") ? body.value().find("path")->as_string_or("") : "");
    auto out_path = tx::fs::validate_payload_path(body.value().find("outPath") ? body.value().find("outPath")->as_string_or("") : "");
    if (!src_path) return tx::net::HttpResponse::error(400, src_path.error().code, src_path.error().message);
    if (!out_path) return tx::net::HttpResponse::error(400, out_path.error().code, out_path.error().message);
    const double time_sec = body.value().find("timeSec") ? body.value().find("timeSec")->as_number(0.0) : 0.0;
    const int max_width = body.value().find("maxWidth") ? static_cast<int>(body.value().find("maxWidth")->as_int(0)) : 0;

    auto vsrc = tx::video::create_platform_frame_source();
    if (!vsrc) return tx::net::HttpResponse::error(501, "UNSUPPORTED", "No native video decoder available");
    if (auto vi = vsrc->open(src_path.value()); !vi) {
      return tx::net::HttpResponse::error(422, vi.error().code, vi.error().message);
    }
    if (auto sk = vsrc->seek(time_sec); !sk) return tx::net::HttpResponse::error(422, sk.error().code, sk.error().message);
    auto f = vsrc->next();
    if (!f || !f.value().has_value()) return tx::net::HttpResponse::error(404, "NOT_FOUND", "No frame at requested time");

    const auto& frame = *f.value();
    tx::image::RgbaImage rgba;
    rgba.width = frame.width;
    rgba.height = frame.height;
    rgba.rgba.resize(frame.bgra.size());
    for (size_t i = 0; i + 3 < frame.bgra.size(); i += 4) {
      rgba.rgba[i + 0] = frame.bgra[i + 2];
      rgba.rgba[i + 1] = frame.bgra[i + 1];
      rgba.rgba[i + 2] = frame.bgra[i + 0];
      rgba.rgba[i + 3] = 255;
    }
    if (max_width > 0 && rgba.width > max_width) {
      rgba = tx::image::resize_rgba_max_width(rgba, max_width);
    }
    if (auto wr = tx::image::write_png_file(out_path.value(), rgba); !wr) {
      return tx::net::HttpResponse::error(500, wr.error().code, wr.error().message);
    }
    tx::json::Value out = tx::json::Value::object();
    out["path"] = tx::path_to_utf8(out_path.value());
    out["width"] = rgba.width;
    out["height"] = rgba.height;
    return tx::net::HttpResponse::json(200, out);
  });

  // ── Jobs ──────────────────────────────────────────────────────────────────
  r.add("POST", "/v1/jobs/transcribe", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string jid = ctx.scheduler.enqueue("transcribe", JobQueue::Heavy, [&ctx, b = body.value()](JobContext& jc) {
      return jobs::run_transcribe(b, ctx.models, jc);
    });
    tx::json::Value o = tx::json::Value::object();
    o["jobId"] = jid;
    return tx::net::HttpResponse::json(202, o);
  });

  r.add("POST", "/v1/jobs/silence", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string jid = ctx.scheduler.enqueue("silence", JobQueue::Light, [&ctx, b = body.value()](JobContext& jc) {
      return jobs::run_silence(b, ctx.models, jc);
    });
    tx::json::Value o = tx::json::Value::object();
    o["jobId"] = jid;
    return tx::net::HttpResponse::json(202, o);
  });

  r.add("POST", "/v1/jobs/peaks", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string jid = ctx.scheduler.enqueue("peaks", JobQueue::Light, [b = body.value()](JobContext& jc) {
      return jobs::run_peaks(b, jc);
    });
    tx::json::Value o = tx::json::Value::object();
    o["jobId"] = jid;
    return tx::net::HttpResponse::json(202, o);
  });

  r.add("POST", "/v1/jobs/track", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string jid = ctx.scheduler.enqueue("track", JobQueue::Light, [b = body.value()](JobContext& jc) {
      return jobs::run_track(b, jc);
    });
    tx::json::Value o = tx::json::Value::object();
    o["jobId"] = jid;
    return tx::net::HttpResponse::json(202, o);
  });

  r.add("POST", "/v1/jobs/render-audio", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string jid = ctx.scheduler.enqueue("render-audio", JobQueue::Light, [b = body.value()](JobContext& jc) {
      return jobs::run_render_audio(b, jc);
    });
    tx::json::Value o = tx::json::Value::object();
    o["jobId"] = jid;
    return tx::net::HttpResponse::json(202, o);
  });

  r.add("POST", "/v1/jobs/analyze-image", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string jid = ctx.scheduler.enqueue("analyze-image", JobQueue::Light, [b = body.value()](JobContext& jc) {
      return jobs::run_analyze_image(b, jc);
    });
    tx::json::Value o = tx::json::Value::object();
    o["jobId"] = jid;
    return tx::net::HttpResponse::json(202, o);
  });

  r.add("GET", "/v1/jobs/{id}", [&ctx](const tx::net::HttpRequest& req) {
    const auto it = req.params.find("id");
    if (it == req.params.end()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing job id");
    auto st = ctx.scheduler.status(it->second);
    if (!st) return tx::net::HttpResponse::error(404, "NOT_FOUND", "Job not found");
    return tx::net::HttpResponse::json(200, to_json(*st));
  });

  r.add("GET", "/v1/jobs/{id}/result", [&ctx](const tx::net::HttpRequest& req) {
    const auto it = req.params.find("id");
    if (it == req.params.end()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing job id");
    tx::json::Value res;
    const auto lookup = ctx.scheduler.get_result(it->second, res);
    if (lookup == JobScheduler::ResultLookup::NotReady) {
      return tx::net::HttpResponse::error(409, "BUSY", "Job is not complete yet");
    }
    if (lookup == JobScheduler::ResultLookup::NotFound) {
      return tx::net::HttpResponse::error(404, "NOT_FOUND", "Job result not found or expired");
    }
    return tx::net::HttpResponse::json(200, res);
  });

  r.add("POST", "/v1/jobs/{id}/cancel", [&ctx](const tx::net::HttpRequest& req) {
    const auto it = req.params.find("id");
    if (it != req.params.end()) ctx.scheduler.cancel(it->second);
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  // ── Clipboard, hotkeys, smart-paste, focus, fonts, keystroke, permissions, URI ──
  r.add("GET", "/v1/clipboard/state", [](const tx::net::HttpRequest&) {
    const auto st = tx::platform::query_clipboard_state();
    tx::json::Value o = tx::json::Value::object();
    o["hasImage"] = st.has_image;
    tx::json::Value fmts = tx::json::Value::array();
    for (const auto& f : st.formats) fmts.as_array().emplace_back(f);
    o["formats"] = std::move(fmts);
    if (st.width) o["width"] = *st.width;
    if (st.height) o["height"] = *st.height;
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("POST", "/v1/clipboard/image", [](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    auto dir = tx::fs::validate_payload_path(body.value().find("dir") ? body.value().find("dir")->as_string_or("") : "");
    if (!dir) return tx::net::HttpResponse::error(400, dir.error().code, dir.error().message);
    const std::string base = body.value().find("basename") ? body.value().find("basename")->as_string_or("paste") : "paste";
    auto saved = tx::platform::save_clipboard_image(dir.value(), base);
    if (!saved) {
      const int code = (saved.error().code == "NOT_FOUND") ? 404 : 500;
      return tx::net::HttpResponse::error(code, saved.error().code, saved.error().message);
    }
    tx::json::Value o = tx::json::Value::object();
    o["path"] = tx::path_to_utf8(saved.value().path);
    o["width"] = saved.value().width;
    o["height"] = saved.value().height;
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("PUT", "/v1/hotkeys", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    std::vector<tx::platform::HotkeyBinding> bindings;
    if (const auto* arr = body.value().find("bindings"); arr && arr->is_array()) {
      for (const auto& item : arr->as_array()) {
        if (!item.is_object()) continue;
        tx::platform::HotkeyBinding b;
        if (auto* v = item.find("id")) b.id = v->as_string_or("");
        if (auto* v = item.find("accelerator")) b.accelerator = v->as_string_or("");
        if (auto* v = item.find("scope")) b.scope = v->as_string_or("premiere-foreground");
        if (!b.id.empty()) bindings.push_back(std::move(b));
      }
    }
    const auto res = ctx.hotkeys.set_bindings(bindings);
    tx::json::Value o = tx::json::Value::object();
    tx::json::Value reg = tx::json::Value::array();
    for (const auto& id : res.registered) reg.as_array().emplace_back(id);
    tx::json::Value fail = tx::json::Value::array();
    for (const auto& f : res.failed) {
      tx::json::Value fo = tx::json::Value::object();
      fo["id"] = f.id;
      fo["reason"] = f.reason;
      fail.as_array().push_back(std::move(fo));
    }
    o["registered"] = std::move(reg);
    o["failed"] = std::move(fail);
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("PUT", "/v1/smart-paste", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const bool enabled = body.value().find("enabled") ? body.value().find("enabled")->as_bool(false) : false;
    const std::string acc = body.value().find("accelerator") ? body.value().find("accelerator")->as_string_or("Ctrl+V") : "Ctrl+V";
    const bool active = ctx.keyboard_hook.configure(enabled, acc);
    tx::json::Value o = tx::json::Value::object();
    o["active"] = active;
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("GET", "/v1/focus", [&ctx](const tx::net::HttpRequest&) {
    const auto f = ctx.focus.current();
    tx::json::Value o = tx::json::Value::object();
    o["app"] = f.app;
    o["processName"] = f.process_name;
    o["pid"] = static_cast<int64_t>(f.pid);
    if (f.title) o["title"] = *f.title;
    o["since"] = f.since;
    o["idleSec"] = f.idle_sec;
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("GET", "/v1/fonts", [fonts_cache](const tx::net::HttpRequest&) {
    std::vector<tx::platform::FontFamily> fams;
    {
      std::lock_guard<std::mutex> lock(fonts_cache->m);
      const int64_t now = tx::monotonic_ms();
      if (fonts_cache->families.empty() || (now - fonts_cache->fetched_ms) > 10 * 60 * 1000) {
        fonts_cache->families = tx::platform::list_system_fonts();
        fonts_cache->fetched_ms = now;
      }
      fams = fonts_cache->families;
    }
    tx::json::Value arr = tx::json::Value::array();
    for (const auto& ff : fams) {
      tx::json::Value fo = tx::json::Value::object();
      fo["family"] = ff.family;
      tx::json::Value st = tx::json::Value::array();
      for (const auto& s : ff.styles) st.as_array().emplace_back(s);
      fo["styles"] = std::move(st);
      arr.as_array().push_back(std::move(fo));
    }
    tx::json::Value o = tx::json::Value::object();
    o["families"] = std::move(arr);
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("POST", "/v1/input/keystroke", [&ctx, limiter](const tx::net::HttpRequest& req) {
    if (!limiter->allow()) {
      return tx::net::HttpResponse::error(429, "BUSY", "Keystroke rate limit exceeded (20/s)");
    }
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string acc = body.value().find("accelerator") ? body.value().find("accelerator")->as_string_or("") : "";
    auto parsed = tx::platform::parse_accelerator(acc);
    if (!parsed) return tx::net::HttpResponse::error(400, "BAD_REQUEST", parsed.error().message);

    const auto f = ctx.focus.current();
    if (!tx::platform::is_adobe_app_id(f.app)) {
      return tx::net::HttpResponse::error(403, "FORBIDDEN", "Keystrokes are only dispatched while an Adobe app is foreground");
    }
    auto res = tx::platform::send_keystroke(parsed.value().canonical(), f.pid);
    if (!res) {
      const int code = (res.error().code == "PERMISSION_REQUIRED") ? 403 : 500;
      return tx::net::HttpResponse::error(code, res.error().code, res.error().message);
    }
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  r.add("GET", "/v1/permissions", [](const tx::net::HttpRequest&) {
    tx::json::Value o = tx::json::Value::object();
    o["accessibility"] = tx::platform::check_accessibility_permission();
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("POST", "/v1/permissions/accessibility/prompt", [](const tx::net::HttpRequest&) {
    (void)tx::platform::prompt_accessibility_permission();
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  r.add("POST", "/v1/uri/register", [&ctx](const tx::net::HttpRequest&) {
    auto res = tx::platform::register_uri_scheme(ctx.exe_path);
    if (!res) return tx::net::HttpResponse::error(500, res.error().code, res.error().message);
    tx::json::Value o = tx::json::Value::object();
    o["registered"] = res.value();
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("POST", "/v1/deeplink", [&ctx](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string url = body.value().find("url") ? body.value().find("url")->as_string_or("") : "";
    if (!tx::starts_with(tx::to_lower_ascii(url), "texther://")) {
      return tx::net::HttpResponse::error(400, "BAD_REQUEST", "URL must start with texther://");
    }
    tx::json::Value ev = tx::json::Value::object();
    ev["type"] = "deeplink";
    ev["url"] = url;
    ctx.events.broadcast(ev);
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  // ── Control Surface bridge (NATIVE_STACK §8.3) ────────────────────────────
  r.add("GET", "/v1/cs/status", [cs](const tx::net::HttpRequest&) {
    std::lock_guard<std::mutex> lock(cs->m);
    const bool connected = (cs->last_poll_ms > 0) && ((tx::monotonic_ms() - cs->last_poll_ms) < 30000);
    tx::json::Value o = tx::json::Value::object();
    o["connected"] = connected;
    tx::json::Value cmds = tx::json::Value::array();
    for (const auto& c : cs->known_commands) cmds.as_array().emplace_back(c);
    o["commands"] = std::move(cmds);
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("GET", "/v1/cs/poll", [cs](const tx::net::HttpRequest& req) {
    int wait_sec = 25;
    if (const std::string w = req.query_param("wait"); !w.empty()) {
      wait_sec = std::clamp(std::atoi(w.c_str()), 1, 30);
    }
    std::unique_lock<std::mutex> lock(cs->m);
    cs->last_poll_ms = tx::monotonic_ms();
    cs->poll_cv.wait_for(lock, std::chrono::seconds(wait_sec),
                         [&]() { return !cs->outgoing.empty() || cs->shutting_down; });
    cs->last_poll_ms = tx::monotonic_ms();
    tx::json::Value arr = tx::json::Value::array();
    while (!cs->outgoing.empty()) {
      arr.as_array().push_back(std::move(cs->outgoing.front()));
      cs->outgoing.pop_front();
    }
    tx::json::Value o = tx::json::Value::object();
    o["requests"] = std::move(arr);
    return tx::net::HttpResponse::json(200, o);
  });

  r.add("POST", "/v1/cs/result", [cs](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string req_id = body.value().find("reqId") ? body.value().find("reqId")->as_string_or("") : "";
    std::shared_ptr<CsPending> p;
    {
      std::lock_guard<std::mutex> lock(cs->m);
      auto it = cs->pending.find(req_id);
      if (it != cs->pending.end()) p = it->second;
      if (const auto* cmds = body.value().find("commands"); cmds && cmds->is_array()) {
        cs->known_commands.clear();
        for (const auto& c : cmds->as_array()) {
          if (c.is_string()) cs->known_commands.push_back(c.as_string());
        }
      }
    }
    if (p) {
      std::lock_guard<std::mutex> lk(p->m);
      p->ok = body.value().find("ok") ? body.value().find("ok")->as_bool(false) : false;
      p->error = body.value().find("error") ? body.value().find("error")->as_string_or("") : "";
      if (const auto* cmds = body.value().find("commands"); cmds && cmds->is_array()) {
        for (const auto& c : cmds->as_array()) {
          if (c.is_string()) p->commands.push_back(c.as_string());
        }
      }
      p->done = true;
      p->cv.notify_all();
    }
    return tx::net::HttpResponse::json(200, tx::json::Value::object());
  });

  r.add("POST", "/v1/cs/request", [cs](const tx::net::HttpRequest& req) {
    auto body = parse_json_body(req);
    if (!body || !body.value().is_object()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON");
    const std::string req_id = tx::generate_uuid_v4();
    auto pending = std::make_shared<CsPending>();
    {
      std::lock_guard<std::mutex> lock(cs->m);
      const bool connected = (cs->last_poll_ms > 0) && ((tx::monotonic_ms() - cs->last_poll_ms) < 30000);
      if (!connected) {
        return tx::net::HttpResponse::error(501, "UNSUPPORTED", "TX_ControlSurface plug-in is not connected");
      }
      tx::json::Value item = body.value();
      item["reqId"] = req_id;
      cs->pending[req_id] = pending;
      cs->outgoing.push_back(std::move(item));
      cs->poll_cv.notify_one();
    }
    bool done = false;
    bool ok_res = false;
    std::vector<std::string> cmds;
    {
      std::unique_lock<std::mutex> lk(pending->m);
      pending->cv.wait_for(lk, std::chrono::seconds(3), [&]() { return pending->done; });
      done = pending->done;
      ok_res = pending->ok;
      cmds = pending->commands;
    }
    {
      std::lock_guard<std::mutex> lock(cs->m);
      cs->pending.erase(req_id);
    }
    if (!done) return tx::net::HttpResponse::error(504, "BUSY", "ControlSurface request timed out");
    tx::json::Value o = tx::json::Value::object();
    o["executed"] = ok_res;
    if (!cmds.empty()) {
      tx::json::Value arr = tx::json::Value::array();
      for (const auto& c : cmds) arr.as_array().emplace_back(c);
      o["commands"] = std::move(arr);
    }
    return tx::net::HttpResponse::json(200, o);
  });

  // ── MCP broker routes (MCP_INTEGRATION §3.2) ──────────────────────────────
  ctx.mcp_broker.mount_routes(r);

  return r;
}

} // namespace tx::helper::api
