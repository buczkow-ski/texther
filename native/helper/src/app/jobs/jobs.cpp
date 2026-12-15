// spec: NATIVE_STACK §4, §5, §6, §9.3
#include "app/jobs/jobs.hpp"

#include <algorithm>
#include <cmath>
#include <memory>

#include "api/types.hpp"
#include "tx/audio/decoder.hpp"
#include "tx/audio/edl_mixer.hpp"
#include "tx/audio/peaks.hpp"
#include "tx/audio/resample.hpp"
#include "tx/audio/silence.hpp"
#include "tx/audio/wav_writer.hpp"
#include "tx/base/fs.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"
#include "tx/image/png_codec.hpp"
#include "tx/stt/model_download.hpp"
#include "tx/stt/vad.hpp"
#include "tx/stt/whisper_engine.hpp"
#include "tx/video/frame_source.hpp"
#include "tx/video/png_sequence_source.hpp"
#include "tx/vision/alpha_bounds.hpp"
#include "tx/vision/banner_detect.hpp"
#include "tx/vision/image.hpp"
#include "tx/vision/tracker.hpp"

namespace tx::helper::jobs {

Result<std::vector<float>> decode_audio_source(const tx::json::Value& audio_src,
                                               int target_rate,
                                               const CancelToken& cancel,
                                               double& out_offset_sec) {
  out_offset_sec = 0.0;
  if (!audio_src.is_object()) return make_error("BAD_REQUEST", "audio source must be an object");
  const std::string kind = audio_src.find("kind") ? audio_src.find("kind")->as_string_or("") : "";

  if (kind == "edl") {
    const auto* edl_v = audio_src.find("edl");
    if (!edl_v) return make_error("BAD_REQUEST", "Missing audio.edl payload");
    auto edl = api::parse_audio_edl(*edl_v);
    if (!edl) return edl.error();
    out_offset_sec = edl.value().range_start_sec;
    return tx::audio::mix_edl_mono(edl.value(), target_rate, cancel);
  }

  if (kind == "file") {
    const std::string raw_path = audio_src.find("path") ? audio_src.find("path")->as_string_or("") : "";
    auto path_res = tx::fs::validate_payload_path(raw_path);
    if (!path_res) return path_res.error();
    const int stream = audio_src.find("stream") ? static_cast<int>(audio_src.find("stream")->as_int(0)) : 0;
    const double start_sec = audio_src.find("startSec") ? audio_src.find("startSec")->as_number(0.0) : 0.0;
    const double end_sec = audio_src.find("endSec") ? audio_src.find("endSec")->as_number(-1.0) : -1.0;

    auto dec_res = tx::audio::open_best_decoder(path_res.value(), stream);
    if (!dec_res) return dec_res.error();
    auto& dec = dec_res.value();
    if (start_sec > 0.0) {
      auto sk = dec->seek(start_sec);
      if (!sk) return sk.error();
    }
    out_offset_sec = std::max(0.0, start_sec);
    const auto& info = dec->info();
    const size_t ch = static_cast<size_t>(std::max(1, info.channels));
    std::vector<float> raw;
    std::vector<float> chunk(4096 * ch);

    while (true) {
      if (cancel.requested()) return make_error("CANCELLED", "Audio decode cancelled");
      double pos = 0.0;
      auto r = dec->read(chunk, pos);
      if (!r) return r.error();
      if (r.value() == 0) break;
      size_t take_frames = r.value();
      if (end_sec > 0.0 && pos >= end_sec) break;
      if (end_sec > 0.0 && pos + static_cast<double>(take_frames) / static_cast<double>(info.sample_rate) > end_sec) {
        take_frames = static_cast<size_t>(std::max(0.0, (end_sec - pos) * static_cast<double>(info.sample_rate)));
      }
      raw.insert(raw.end(), chunk.begin(), chunk.begin() + static_cast<std::ptrdiff_t>(take_frames * ch));
      if (take_frames < r.value()) break;
    }

    auto mono = tx::audio::downmix_interleaved(raw, info.channels, "mix");
    return tx::audio::resample_mono(mono, info.sample_rate, target_rate);
  }

  return make_error("BAD_REQUEST", "Unsupported audio.kind: " + kind);
}

Result<tx::json::Value> run_transcribe(const tx::json::Value& body,
                                       const tx::stt::ModelRegistry& registry,
                                       JobContext& ctx) {
  const auto* audio_v = body.find("audio");
  if (!audio_v) return make_error("BAD_REQUEST", "Missing audio field");

  const std::string model_choice = body.find("model") ? body.find("model")->as_string_or("fast") : "fast";
  std::optional<tx::stt::ManifestModel> model_meta;
  tx::stt::ModelKind kind = tx::stt::ModelKind::Fast;
  if (model_choice == "precise") {
    model_meta = registry.find_by_role("precise");
    kind = tx::stt::ModelKind::Precise;
  } else if (model_choice == "dev-tiny" || model_choice == "whisper-tiny-en-dev") {
    model_meta = registry.find_by_role("dev");
    kind = tx::stt::ModelKind::DevTiny;
  } else if (model_choice == "fast" || model_choice.empty()) {
    model_meta = registry.find_by_role("fast");
    kind = tx::stt::ModelKind::Fast;
  } else if (auto by_id = registry.find_by_id(model_choice)) {
    model_meta = by_id;
    if (by_id->role == "stt-precise" || by_id->role == "precise") {
      kind = tx::stt::ModelKind::Precise;
    } else if (by_id->role == "stt-test" || by_id->role == "dev") {
      kind = tx::stt::ModelKind::DevTiny;
    } else {
      kind = tx::stt::ModelKind::Fast;
    }
  } else {
    model_meta = registry.find_by_role("fast");
    kind = tx::stt::ModelKind::Fast;
  }
  if (!model_meta) return make_error("MODEL_MISSING", "Requested model not found in manifest");
  auto model_path = registry.resolve_existing(*model_meta);
  if (!model_path) return make_error("MODEL_MISSING", "Model file is not installed: " + model_meta->id);

  if (ctx.report_progress) ctx.report_progress(0.05, "decoding", -1);
  double offset_sec = 0.0;
  auto pcm = decode_audio_source(*audio_v, 16000, ctx.cancel, offset_sec);
  if (!pcm) return pcm.error();
  if (ctx.cancel.requested()) return make_error("CANCELLED", "Cancelled");

  tx::stt::EngineOptions eopts;
  eopts.model = *model_path;
  eopts.kind = kind;
  if (auto vad_meta = registry.find_by_role("vad")) {
    eopts.vad_model = registry.resolve_existing(*vad_meta);
  }
  const std::string dev = body.find("device") ? body.find("device")->as_string_or("auto") : "auto";
  if (dev == "cpu") eopts.device = tx::stt::Device::Cpu;
  else if (dev == "gpu") eopts.device = tx::stt::Device::Gpu;
  else eopts.device = tx::stt::Device::Auto;
  if (auto* t = body.find("threads")) eopts.threads = static_cast<int>(t->as_int(0));
  if (auto* g = body.find("gpuIndex")) eopts.gpu_index = static_cast<int>(g->as_int(0));

  auto eng = tx::stt::WhisperEngine::load(eopts);
  if (!eng) return eng.error();

  tx::stt::TranscribeOptions topts;
  if (auto* l = body.find("language")) topts.language = l->as_string_or("auto");
  if (auto* t = body.find("task")) topts.translate = (t->as_string_or("transcribe") == "translate");
  if (auto* b = body.find("beamSize")) topts.beam_size = static_cast<int>(b->as_int(kind == tx::stt::ModelKind::Precise ? 5 : 1));
  else topts.beam_size = (kind == tx::stt::ModelKind::Precise) ? 5 : 1;
  if (auto* ip = body.find("initialPrompt")) topts.initial_prompt = ip->as_string_or("");
  if (auto* ep = body.find("emitPartial")) topts.emit_partial = ep->as_bool(true);
  if (const auto* vad = body.find("vad"); vad && vad->is_object()) {
    if (auto* v = vad->find("enabled")) topts.vad.enabled = v->as_bool(true);
    if (auto* v = vad->find("threshold")) topts.vad.threshold = static_cast<float>(v->as_number(0.5));
    if (auto* v = vad->find("minSpeechMs")) topts.vad.min_speech_ms = static_cast<int>(v->as_int(250));
    if (auto* v = vad->find("minSilenceMs")) topts.vad.min_silence_ms = static_cast<int>(v->as_int(100));
    if (auto* v = vad->find("speechPadMs")) topts.vad.speech_pad_ms = static_cast<int>(v->as_int(30));
  }

  auto tr = eng.value()->transcribe(
      pcm.value(),
      offset_sec,
      topts,
      [&](tx::stt::Progress p) {
        if (ctx.report_progress) ctx.report_progress(0.1 + 0.9 * static_cast<double>(p.fraction), p.stage, -1);
      },
      [&](std::span<const tx::stt::Segment> segs) {
        if (ctx.report_partial) {
          tx::json::Value arr = tx::json::Value::array();
          for (const auto& s : segs) arr.as_array().push_back(api::to_json(s));
          ctx.report_partial(arr);
        }
      },
      ctx.cancel);
  if (!tr) return tr.error();

  tr.value().model = model_meta->id;
  tr.value().created_at = tx::now_iso8601_utc();
  auto out = api::to_json(tr.value());
  out["backend"] = eng.value()->backend().backend;
  out["fellBackToCpu"] = eng.value()->backend().fell_back_to_cpu;
  return out;
}

Result<tx::json::Value> run_silence(const tx::json::Value& body,
                                    const tx::stt::ModelRegistry& registry,
                                    JobContext& ctx) {
  const auto* audio_v = body.find("audio");
  if (!audio_v) return make_error("BAD_REQUEST", "Missing audio field");

  if (ctx.report_progress) ctx.report_progress(0.1, "decoding", -1);
  double offset_sec = 0.0;
  auto pcm = decode_audio_source(*audio_v, 16000, ctx.cancel, offset_sec);
  if (!pcm) return pcm.error();
  if (ctx.cancel.requested()) return make_error("CANCELLED", "Cancelled");

  tx::audio::SilenceOptions opts;
  if (const auto* th = body.find("thresholdDb")) {
    if (th->is_string() && th->as_string() == "auto") {
      opts.auto_threshold = true;
    } else if (th->is_number()) {
      opts.auto_threshold = false;
      opts.threshold_db = th->as_number(-35.0);
    }
  }
  if (auto* v = body.find("minSilenceMs")) opts.min_silence_ms = static_cast<int>(v->as_int(300));
  if (auto* v = body.find("hopMs")) opts.hop_ms = static_cast<int>(v->as_int(10));
  if (auto* v = body.find("detectBreaths")) opts.detect_breaths = v->as_bool(false);
  if (auto* v = body.find("breathMinMs")) opts.breath_min_ms = static_cast<int>(v->as_int(120));
  if (auto* v = body.find("breathMaxMs")) opts.breath_max_ms = static_cast<int>(v->as_int(800));
  if (auto* v = body.find("useVad")) opts.use_vad = v->as_bool(false);

  std::vector<float> vad_probs;
  if (opts.use_vad) {
    if (ctx.report_progress) ctx.report_progress(0.45, "vad", -1);
    std::filesystem::path vad_path;
    if (auto vad_meta = registry.find_by_role("vad")) {
      if (auto p = registry.resolve_existing(*vad_meta)) vad_path = *p;
    }
    auto vp = tx::stt::compute_vad_probabilities(pcm.value(), vad_path);
    if (vp) vad_probs = std::move(vp.value());
  }

  if (ctx.report_progress) ctx.report_progress(0.75, "analyzing", -1);
  auto res = tx::audio::detect_silence(pcm.value(), 16000, opts, vad_probs);
  if (offset_sec != 0.0) {
    for (auto& rg : res.ranges) {
      rg.start_sec += offset_sec;
      rg.end_sec += offset_sec;
    }
  }
  return api::to_json(res);
}

Result<tx::json::Value> run_peaks(const tx::json::Value& body, JobContext& ctx) {
  const auto* audio_v = body.find("audio");
  if (!audio_v) return make_error("BAD_REQUEST", "Missing audio field");
  const double pps = body.find("pointsPerSecond") ? body.find("pointsPerSecond")->as_number(20.0) : 20.0;

  double offset_sec = 0.0;
  auto pcm = decode_audio_source(*audio_v, 16000, ctx.cancel, offset_sec);
  if (!pcm) return pcm.error();
  if (ctx.cancel.requested()) return make_error("CANCELLED", "Cancelled");

  const auto peaks = tx::audio::compute_peaks(pcm.value(), 16000, pps);
  tx::json::Value out = tx::json::Value::object();
  tx::json::Value pa = tx::json::Value::array();
  tx::json::Value ra = tx::json::Value::array();
  for (float x : peaks.peaks) pa.as_array().emplace_back(static_cast<double>(x));
  for (float x : peaks.rms) ra.as_array().emplace_back(static_cast<double>(x));
  out["peaks"] = std::move(pa);
  out["rms"] = std::move(ra);
  out["sfxPeakOffsetSec"] = peaks.sfx_peak_offset_sec;
  return out;
}

Result<tx::json::Value> run_track(const tx::json::Value& body, JobContext& ctx) {
  const auto* video_v = body.find("video");
  if (!video_v || !video_v->is_object()) return make_error("BAD_REQUEST", "Missing video source");

  const std::string kind = video_v->find("kind") ? video_v->find("kind")->as_string_or("file") : "file";
  std::unique_ptr<tx::video::FrameSource> src;
  std::filesystem::path open_path;

  if (kind == "pngSequence") {
    const std::string raw_dir = video_v->find("dir") ? video_v->find("dir")->as_string_or("") : "";
    auto dir_res = tx::fs::validate_payload_path(raw_dir);
    if (!dir_res) return dir_res.error();
    const std::string pat = video_v->find("pattern") ? video_v->find("pattern")->as_string_or("frame_%05d.png") : "frame_%05d.png";
    const double fps = video_v->find("fps") ? video_v->find("fps")->as_number(30.0) : 30.0;
    src = std::make_unique<tx::video::PngSequenceSource>(dir_res.value(), pat, fps);
    open_path = dir_res.value();
  } else {
    const std::string raw_path = video_v->find("path") ? video_v->find("path")->as_string_or("") : "";
    auto path_res = tx::fs::validate_payload_path(raw_path);
    if (!path_res) return path_res.error();
    src = tx::video::create_platform_frame_source();
    if (!src) return make_error("DECODE_FAILED", "No platform video decoder available");
    open_path = path_res.value();
  }

  auto info = src->open(open_path);
  if (!info) return info.error();

  const double start_sec = body.find("startSec") ? body.find("startSec")->as_number(0.0) : 0.0;
  const double end_sec = body.find("endSec") ? body.find("endSec")->as_number(info.value().duration_sec) : info.value().duration_sec;
  const double fps = body.find("fps") ? body.find("fps")->as_number(info.value().fps) : info.value().fps;

  tx::vision::TrackConfig cfg;
  const std::string mode = body.find("mode") ? body.find("mode")->as_string_or("point") : "point";
  if (mode == "planar") cfg.mode = tx::vision::TrackMode::Planar;
  else if (mode == "stabilize") cfg.mode = tx::vision::TrackMode::Stabilize;
  else cfg.mode = tx::vision::TrackMode::Point;

  if (const auto* roi = body.find("roi"); roi && roi->is_object()) {
    cfg.roi_norm.x = static_cast<float>(roi->find("x") ? roi->find("x")->as_number(0.4) : 0.4);
    cfg.roi_norm.y = static_cast<float>(roi->find("y") ? roi->find("y")->as_number(0.4) : 0.4);
    cfg.roi_norm.w = static_cast<float>(roi->find("w") ? roi->find("w")->as_number(0.2) : 0.2);
    cfg.roi_norm.h = static_cast<float>(roi->find("h") ? roi->find("h")->as_number(0.2) : 0.2);
  }
  if (const auto* q = body.find("quad"); q && q->is_array() && q->as_array().size() == 4) {
    for (size_t i = 0; i < 4; ++i) {
      const auto& pt = q->as_array()[i];
      if (pt.is_array() && pt.as_array().size() >= 2) {
        cfg.quad_norm[i] = tx::vision::Point2f{static_cast<float>(pt.as_array()[0].as_number()),
                                               static_cast<float>(pt.as_array()[1].as_number())};
      }
    }
  }
  if (const auto* p = body.find("params"); p && p->is_object()) {
    if (auto* v = p->find("maxFeatures")) cfg.params.max_features = static_cast<int>(v->as_int(200));
    if (auto* v = p->find("winSize")) cfg.params.win_size = static_cast<int>(v->as_int(21));
    if (auto* v = p->find("pyramidLevels")) cfg.params.pyramid_levels = static_cast<int>(v->as_int(4));
    if (auto* v = p->find("fbErrorPx")) cfg.params.fb_error_px = static_cast<float>(v->as_number(1.0));
    if (auto* v = p->find("ransacPx")) cfg.params.ransac_px = static_cast<float>(v->as_number(2.0));
    if (auto* v = p->find("analysisWidth")) cfg.params.analysis_width = static_cast<int>(v->as_int(960));
  }

  auto sk = src->seek(start_sec);
  if (!sk) return sk.error();

  tx::vision::Tracker tracker(cfg);
  tx::json::Value frames_json = tx::json::Value::array();
  bool first = true;
  const double total_span = std::max(0.001, end_sec - start_sec);

  while (true) {
    if (ctx.cancel.requested()) return make_error("CANCELLED", "Tracking cancelled");
    auto f_opt = src->next();
    if (!f_opt) return f_opt.error();
    if (!f_opt.value().has_value()) break;
    const auto& frame = *f_opt.value();
    if (end_sec > start_sec && frame.time_sec > end_sec + (0.5 / std::max(1.0, fps))) break;

    if (!first && tracker.lost_at_frame().has_value()) {
      tx::vision::TrackFrameOutput lost_f;
      lost_f.frame = frame.index;
      lost_f.time_sec = frame.time_sec;
      lost_f.ok = false;
      lost_f.confidence = 0.0f;
      frames_json.as_array().push_back(api::to_json(lost_f));
    } else {
      auto luma = tx::vision::bgra_to_luma_rec709(frame.bgra, frame.width, frame.height);
      auto out_frame = first ? tracker.init_frame(luma, frame.index, frame.time_sec)
                             : tracker.step_frame(luma, frame.index, frame.time_sec);
      first = false;
      frames_json.as_array().push_back(api::to_json(out_frame));
    }

    if (ctx.report_progress) {
      const double frac = std::clamp((frame.time_sec - start_sec) / total_span, 0.0, 1.0);
      ctx.report_progress(frac, "tracking", -1);
    }
  }

  tx::json::Value out = tx::json::Value::object();
  out["fps"] = fps;
  out["frames"] = std::move(frames_json);
  if (tracker.lost_at_frame()) out["lostAtFrame"] = *tracker.lost_at_frame();
  return out;
}

Result<tx::json::Value> run_render_audio(const tx::json::Value& body, JobContext& ctx) {
  const auto* audio_v = body.find("audio");
  const auto* out_v = body.find("outPath");
  if (!audio_v || !out_v || !out_v->is_string()) {
    return make_error("BAD_REQUEST", "render-audio requires audio and outPath");
  }
  auto out_path = tx::fs::validate_payload_path(out_v->as_string());
  if (!out_path) return out_path.error();

  const int sr = body.find("sampleRate") ? static_cast<int>(body.find("sampleRate")->as_int(48000)) : 48000;
  const int ch = body.find("channels") ? static_cast<int>(body.find("channels")->as_int(1)) : 1;

  double offset_sec = 0.0;
  auto mono = decode_audio_source(*audio_v, sr, ctx.cancel, offset_sec);
  if (!mono) return mono.error();

  std::vector<float> interleaved;
  if (ch <= 1) {
    interleaved = std::move(mono.value());
  } else {
    interleaved.resize(mono.value().size() * static_cast<size_t>(ch));
    for (size_t i = 0; i < mono.value().size(); ++i) {
      for (int c = 0; c < ch; ++c) {
        interleaved[i * static_cast<size_t>(ch) + static_cast<size_t>(c)] = mono.value()[i];
      }
    }
  }

  auto wr = tx::audio::write_wav(out_path.value(), interleaved, sr, std::max(1, ch), tx::audio::WavFormat::Pcm16);
  if (!wr) return wr.error();

  tx::json::Value res = tx::json::Value::object();
  res["path"] = tx::path_to_utf8(out_path.value());
  return res;
}

Result<tx::json::Value> run_analyze_image(const tx::json::Value& body, JobContext& /*ctx*/) {
  const auto* path_v = body.find("path");
  const auto* op_v = body.find("op");
  if (!path_v || !path_v->is_string() || !op_v || !op_v->is_string()) {
    return make_error("BAD_REQUEST", "analyze-image requires path and op");
  }
  auto path_res = tx::fs::validate_payload_path(path_v->as_string());
  if (!path_res) return path_res.error();

  auto img = tx::image::decode_image_file(path_res.value());
  if (!img) return img.error();

  const std::string& op = op_v->as_string();
  if (op == "alphaBounds") {
    const auto ab = tx::vision::compute_alpha_bounds(img.value(), 8);
    tx::json::Value out = tx::json::Value::object();
    out["x"] = ab.x;
    out["y"] = ab.y;
    out["w"] = ab.w;
    out["h"] = ab.h;
    out["imageWidth"] = ab.image_width;
    out["imageHeight"] = ab.image_height;
    out["empty"] = ab.empty;
    return out;
  }
  if (op == "histogram") {
    const auto luma = tx::vision::rgba_to_luma_rec709(img.value().rgba, img.value().width, img.value().height);
    const auto hist = tx::vision::compute_luma_histogram(luma);
    tx::json::Value bins = tx::json::Value::array();
    for (uint32_t c : hist) bins.as_array().emplace_back(static_cast<double>(c));
    tx::json::Value out = tx::json::Value::object();
    out["bins"] = std::move(bins);
    return out;
  }
  if (op == "bannerDetect") {
    const auto luma = tx::vision::rgba_to_luma_rec709(img.value().rgba, img.value().width, img.value().height);
    const auto bd = tx::vision::detect_premiere_banner(luma);
    tx::json::Value box = tx::json::Value::object();
    box["x"] = static_cast<double>(bd.box.x);
    box["y"] = static_cast<double>(bd.box.y);
    box["w"] = static_cast<double>(bd.box.w);
    box["h"] = static_cast<double>(bd.box.h);
    tx::json::Value out = tx::json::Value::object();
    out["detected"] = bd.detected;
    out["confidence"] = static_cast<double>(bd.confidence);
    out["box"] = std::move(box);
    return out;
  }
  return make_error("BAD_REQUEST", "Unknown analyze-image op: " + op);
}

Result<tx::json::Value> run_model_download(const std::string& model_id,
                                           const tx::stt::ModelRegistry& registry,
                                           JobContext& ctx) {
  auto res = tx::stt::download_model(
      registry,
      model_id,
      [&](tx::stt::DownloadProgress p) {
        if (ctx.report_progress) {
          ctx.report_progress(static_cast<double>(p.fraction), p.stage.empty() ? "downloading" : p.stage, -1);
        }
      },
      ctx.cancel);
  if (!res) return res.error();
  return api::to_json(res.value());
}

} // namespace tx::helper::jobs
