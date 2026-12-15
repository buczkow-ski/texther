// spec: NATIVE_STACK §9.1, MCP_INTEGRATION §7.2
#include "cli/commands.hpp"

#include <chrono>
#include <cstdlib>
#include <iostream>

#include "app/daemon.hpp"
#include "app/jobs/jobs.hpp"
#include "mcp/relay.hpp"
#include "mcp/stdio.hpp"
#include "tx/base/fs.hpp"
#include "tx/base/json.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"
#include "tx/net/socket.hpp"
#include "tx/platform/paths.hpp"
#include "tx/platform/process.hpp"
#include "tx/stt/model_download.hpp"
#include "tx/stt/model_registry.hpp"
#include "tx/stt/whisper_engine.hpp"
#include "tx/vision/tracker.hpp"

namespace tx::helper::cli {

namespace {

std::string version_str() {
#ifdef TEXTHER_VERSION
  return TEXTHER_VERSION;
#else
  return "0.1.0";
#endif
}

void print_usage() {
  std::cerr << "TextherHelper " << version_str() << "\n"
            << "Usage:\n"
            << "  TextherHelper serve [--parent-pid N] [--data-dir P] [--resident] [--log-level debug|info|warn] [--port 0]\n"
            << "  TextherHelper uri <texther://...>\n"
            << "  TextherHelper mcp [--data-dir P] [--log-level warn] [--client-name-override X]\n"
            << "  TextherHelper models list|download <id>|verify|import <id> <file>\n"
            << "  TextherHelper transcribe <audio-file> [--model fast|precise|dev-tiny] [--lang auto] [--json out.json] [--device auto|cpu|gpu]\n"
            << "  TextherHelper silence <audio-file> [--json out.json]\n"
            << "  TextherHelper track <video-file> --mode point|planar|stabilize --roi x,y,w,h [--start s --end s] [--json out.json] [--bench]\n"
            << "  TextherHelper version\n";
}

int cmd_uri(const std::vector<std::string>& args) {
  if (args.size() < 2) {
    print_usage();
    return 2;
  }
  const std::string& url = args[1];
  const auto paths = tx::platform::resolve_app_paths();
  const auto sess_txt = tx::fs::read_text(paths.run_dir / "session.json");
  if (!sess_txt) return 4;
  const auto sess = tx::json::parse(sess_txt.value());
  if (!sess || !sess.value().is_object()) return 4;
  const uint16_t port = static_cast<uint16_t>(sess.value().find("port") ? sess.value().find("port")->as_int(0) : 0);
  const std::string token = sess.value().find("token") ? sess.value().find("token")->as_string_or("") : "";
  if (port == 0 || token.empty()) return 4;

  tx::json::Value body = tx::json::Value::object();
  body["url"] = url;
  auto resp = tx::net::local_http_request(port, "POST", "/v1/deeplink", token, tx::json::stringify(body), 5000);
  if (!resp || resp.value().status != 200) return 4;
  return 0;
}

int cmd_models(const std::vector<std::string>& args) {
  if (args.size() < 2) {
    print_usage();
    return 2;
  }
  const auto paths = tx::platform::resolve_app_paths();
  tx::stt::ModelRegistry reg(paths.models_dir, paths.bundled_models_dir);
  const std::string& sub = args[1];

  if (sub == "list") {
    for (const auto& m : reg.scan(true)) {
      std::cout << m.id << "\t" << m.file << "\t" << m.size_bytes << "\t"
                << (m.present ? "present" : "missing") << "\t" << m.verified << "\n";
    }
    return 0;
  }
  if (sub == "verify") {
    bool all_ok = true;
    for (const auto& m : reg.scan(true, true)) {
      if (m.present && m.verified == "false") {
        std::cerr << "Hash mismatch: " << m.id << "\n";
        all_ok = false;
      }
    }
    return all_ok ? 0 : 1;
  }
  if (sub == "download" && args.size() >= 3) {
    tx::CancelToken cancel;
    auto res = tx::stt::download_model(
        reg, args[2],
        [](tx::stt::DownloadProgress p) {
          std::cerr << "\rDownloading: " << static_cast<int>(p.fraction * 100.0f) << "%" << std::flush;
        },
        cancel);
    std::cerr << "\n";
    if (!res) {
      std::cerr << "Error: " << res.error().message << "\n";
      return res.error().code == "CANCELLED" ? 130 : 1;
    }
    return 0;
  }
  if (sub == "import" && args.size() >= 4) {
    auto res = reg.import_model(args[2], tx::path_from_utf8(args[3]));
    if (!res) {
      std::cerr << "Error: " << res.error().message << "\n";
      return 1;
    }
    std::cout << "Imported " << res.value().id << " verified=" << res.value().verified << "\n";
    return 0;
  }
  print_usage();
  return 2;
}

int cmd_transcribe(const std::vector<std::string>& args) {
  if (args.size() < 2) {
    print_usage();
    return 2;
  }
  tx::stt::init_backends(tx::platform::executable_dir());

  std::string file = args[1];
  std::string model = "fast";
  std::string lang = "auto";
  std::string device = "auto";
  std::string out_json;
  for (size_t i = 2; i < args.size(); ++i) {
    if (args[i] == "--model" && i + 1 < args.size()) model = args[++i];
    else if (args[i] == "--lang" && i + 1 < args.size()) lang = args[++i];
    else if (args[i] == "--device" && i + 1 < args.size()) device = args[++i];
    else if (args[i] == "--json" && i + 1 < args.size()) out_json = args[++i];
  }

  const auto abs_file = std::filesystem::absolute(tx::path_from_utf8(file));
  tx::json::Value audio = tx::json::Value::object();
  audio["kind"] = "file";
  audio["path"] = tx::path_to_utf8(abs_file);

  tx::json::Value req = tx::json::Value::object();
  req["audio"] = std::move(audio);
  req["model"] = model;
  req["language"] = lang;
  req["device"] = device;
  req["emitPartial"] = false;

  const auto paths = tx::platform::resolve_app_paths();
  std::filesystem::path mdir = paths.models_dir;
  if (const char* env = std::getenv("TEXTHER_TEST_MODELS_DIR"); env && *env) {
    mdir = tx::path_from_utf8(env);
  }
  tx::stt::ModelRegistry reg(mdir, paths.bundled_models_dir);

  JobContext jc;
  jc.job_id = "cli_transcribe";
  auto res = jobs::run_transcribe(req, reg, jc);
  if (!res) {
    std::cerr << "Error [" << res.error().code << "]: " << res.error().message << "\n";
    return res.error().code == "CANCELLED" ? 130 : 1;
  }
  const std::string text = tx::json::stringify(res.value(), 2);
  if (!out_json.empty()) {
    auto w = tx::fs::write_text_atomic(tx::path_from_utf8(out_json), text);
    if (!w) return 1;
  } else {
    std::cout << text << "\n";
  }
  return 0;
}

int cmd_silence(const std::vector<std::string>& args) {
  if (args.size() < 2) {
    print_usage();
    return 2;
  }
  std::string file = args[1];
  std::string out_json;
  for (size_t i = 2; i < args.size(); ++i) {
    if (args[i] == "--json" && i + 1 < args.size()) out_json = args[++i];
  }

  const auto abs_file = std::filesystem::absolute(tx::path_from_utf8(file));
  tx::json::Value audio = tx::json::Value::object();
  audio["kind"] = "file";
  audio["path"] = tx::path_to_utf8(abs_file);

  tx::json::Value req = tx::json::Value::object();
  req["audio"] = std::move(audio);
  req["thresholdDb"] = "auto";
  req["minSilenceMs"] = 300;
  req["hopMs"] = 10;

  const auto paths = tx::platform::resolve_app_paths();
  tx::stt::ModelRegistry reg(paths.models_dir, paths.bundled_models_dir);
  JobContext jc;
  jc.job_id = "cli_silence";
  auto res = jobs::run_silence(req, reg, jc);
  if (!res) {
    std::cerr << "Error: " << res.error().message << "\n";
    return 1;
  }
  const std::string text = tx::json::stringify(res.value(), 2);
  if (!out_json.empty()) {
    auto w = tx::fs::write_text_atomic(tx::path_from_utf8(out_json), text);
    if (!w) return 1;
  } else {
    std::cout << text << "\n";
  }
  return 0;
}

int cmd_track_bench() {
  // Synthetic 960x540 benchmark measuring tracker FPS per NATIVE_STACK §6.5
  constexpr int W = 960, H = 540, N = 30;
  tx::vision::Gray32f base(W, H, 0.0f);
  for (int y = 0; y < H; ++y) {
    for (int x = 0; x < W; ++x) {
      const float v = 0.5f + 0.25f * std::sin(static_cast<float>(x) * 0.17f) * std::cos(static_cast<float>(y) * 0.19f) +
                      0.25f * std::sin(static_cast<float>(x + y) * 0.31f);
      base.at(x, y) = std::clamp(v, 0.0f, 1.0f);
    }
  }
  for (auto mode : {tx::vision::TrackMode::Point, tx::vision::TrackMode::Planar, tx::vision::TrackMode::Stabilize}) {
    tx::vision::TrackConfig cfg;
    cfg.mode = mode;
    cfg.params.analysis_width = W;
    tx::vision::Tracker tr(cfg);
    const int64_t t0 = tx::monotonic_us();
    (void)tr.init_frame(base, 0, 0.0);
    for (int f = 1; f < N; ++f) (void)tr.step_frame(base, f, static_cast<double>(f) / 30.0);
    const double sec = static_cast<double>(std::max<int64_t>(1, tx::monotonic_us() - t0)) / 1e6;
    const char* name = (mode == tx::vision::TrackMode::Point) ? "point"
                                                              : (mode == tx::vision::TrackMode::Planar ? "planar" : "stabilize");
    std::cout << "bench " << name << ": " << (static_cast<double>(N) / sec) << " fps\n";
  }
  return 0;
}

int cmd_track(const std::vector<std::string>& args) {
  for (const auto& a : args) {
    if (a == "--bench") return cmd_track_bench();
  }
  if (args.size() < 2) {
    print_usage();
    return 2;
  }
  std::string file = args[1];
  std::string mode = "point";
  std::string roi_str = "0.4,0.4,0.2,0.2";
  std::string out_json;
  double start_s = 0.0;
  double end_s = 0.0;
  for (size_t i = 2; i < args.size(); ++i) {
    if (args[i] == "--mode" && i + 1 < args.size()) mode = args[++i];
    else if (args[i] == "--roi" && i + 1 < args.size()) roi_str = args[++i];
    else if (args[i] == "--start" && i + 1 < args.size()) start_s = std::atof(args[++i].c_str());
    else if (args[i] == "--end" && i + 1 < args.size()) end_s = std::atof(args[++i].c_str());
    else if (args[i] == "--json" && i + 1 < args.size()) out_json = args[++i];
  }

  const auto roi_parts = tx::split(roi_str, ',');
  tx::json::Value roi = tx::json::Value::object();
  roi["x"] = roi_parts.size() > 0 ? std::atof(roi_parts[0].c_str()) : 0.4;
  roi["y"] = roi_parts.size() > 1 ? std::atof(roi_parts[1].c_str()) : 0.4;
  roi["w"] = roi_parts.size() > 2 ? std::atof(roi_parts[2].c_str()) : 0.2;
  roi["h"] = roi_parts.size() > 3 ? std::atof(roi_parts[3].c_str()) : 0.2;

  const auto abs_file = std::filesystem::absolute(tx::path_from_utf8(file));
  tx::json::Value video = tx::json::Value::object();
  video["kind"] = "file";
  video["path"] = tx::path_to_utf8(abs_file);

  tx::json::Value req = tx::json::Value::object();
  req["video"] = std::move(video);
  req["mode"] = mode;
  req["roi"] = std::move(roi);
  req["startSec"] = start_s;
  if (end_s > start_s) req["endSec"] = end_s;

  JobContext jc;
  jc.job_id = "cli_track";
  auto res = jobs::run_track(req, jc);
  if (!res) {
    std::cerr << "Error: " << res.error().message << "\n";
    return 1;
  }
  const std::string text = tx::json::stringify(res.value(), 2);
  if (!out_json.empty()) {
    auto w = tx::fs::write_text_atomic(tx::path_from_utf8(out_json), text);
    if (!w) return 1;
  } else {
    std::cout << text << "\n";
  }
  return 0;
}

} // namespace

int dispatch(const std::vector<std::string>& args) {
  if (args.empty()) {
    print_usage();
    return 2;
  }

  const std::string& cmd = args[0];
  if (cmd == "version" || cmd == "--version") {
    std::cout << "TextherHelper " << version_str() << "\n";
    return 0;
  }

  if (cmd == "serve") {
    DaemonOptions opts;
    for (size_t i = 1; i < args.size(); ++i) {
      if (args[i] == "--parent-pid" && i + 1 < args.size()) {
        opts.parent_pid = static_cast<uint32_t>(std::strtoul(args[++i].c_str(), nullptr, 10));
      } else if (args[i] == "--data-dir" && i + 1 < args.size()) {
        opts.data_dir = tx::path_from_utf8(args[++i]);
      } else if (args[i] == "--resident") {
        opts.resident = true;
      } else if (args[i] == "--log-level" && i + 1 < args.size()) {
        opts.log_level = args[++i];
      } else if (args[i] == "--port" && i + 1 < args.size()) {
        opts.port = static_cast<uint16_t>(std::strtoul(args[++i].c_str(), nullptr, 10));
      }
    }
    return run_daemon(opts);
  }

  if (cmd == "mcp") {
    mcp::configure_binary_stdio();
    mcp::RelayOptions opts;
    for (size_t i = 1; i < args.size(); ++i) {
      if (args[i] == "--data-dir" && i + 1 < args.size()) {
        opts.data_dir = tx::path_from_utf8(args[++i]);
      } else if (args[i] == "--log-level" && i + 1 < args.size()) {
        opts.log_level = args[++i];
      } else if (args[i] == "--client-name-override" && i + 1 < args.size()) {
        opts.client_name_override = args[++i];
      }
    }
    return mcp::run_mcp_relay(opts, std::cin, std::cout);
  }

  if (cmd == "uri") return cmd_uri(args);
  if (cmd == "models") return cmd_models(args);
  if (cmd == "transcribe") return cmd_transcribe(args);
  if (cmd == "silence") return cmd_silence(args);
  if (cmd == "track") return cmd_track(args);

  print_usage();
  return 2;
}

} // namespace tx::helper::cli
