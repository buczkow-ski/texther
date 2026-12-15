// spec: ARCHITECTURE §4.5, NATIVE_STACK §2
#include "api/types.hpp"

#include "tx/base/fs.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"

namespace tx::helper::api {

tx::json::Value to_json(const HealthInfo& h) {
  tx::json::Value root = tx::json::Value::object();
  root["name"] = "TextherHelper";
  root["version"] = h.version;
  root["protocol"] = 1;
  root["pid"] = static_cast<int64_t>(h.pid);
  root["startedAt"] = h.started_at;
  root["platform"] = h.platform;

  tx::json::Value backends = tx::json::Value::object();
  backends["cpu"] = true;
  backends["vulkan"] = h.vulkan;
  backends["metal"] = h.metal;
  backends["accelerate"] = h.accelerate;
  root["backends"] = std::move(backends);

  tx::json::Value gpus = tx::json::Value::array();
  for (const auto& g : h.gpus) {
    tx::json::Value go = tx::json::Value::object();
    go["name"] = g.name;
    go["backend"] = g.backend;
    if (g.vram_mb > 0) go["vramMB"] = g.vram_mb;
    gpus.as_array().push_back(std::move(go));
  }
  root["gpus"] = std::move(gpus);

  tx::json::Value wh = tx::json::Value::object();
  wh["version"] = h.whisper_version;
  root["whisper"] = std::move(wh);
  root["resident"] = h.resident;
  return root;
}

tx::json::Value to_json(const tx::stt::ModelStatus& m) {
  tx::json::Value o = tx::json::Value::object();
  o["id"] = m.id;
  o["file"] = m.file;
  o["sizeBytes"] = static_cast<double>(m.size_bytes);
  o["present"] = m.present;
  if (m.verified == "true") o["verified"] = true;
  else if (m.verified == "false") o["verified"] = false;
  else o["verified"] = "unknown-hash";
  if (m.path) o["path"] = tx::path_to_utf8(*m.path);
  return o;
}

tx::json::Value to_json(const tx::stt::Segment& seg) {
  tx::json::Value o = tx::json::Value::object();
  o["id"] = seg.id;
  o["start"] = seg.start_sec;
  o["end"] = seg.end_sec;
  o["text"] = seg.text;
  tx::json::Value words = tx::json::Value::array();
  for (const auto& w : seg.words) {
    tx::json::Value wo = tx::json::Value::object();
    wo["text"] = w.text;
    wo["start"] = w.start_sec;
    wo["end"] = w.end_sec;
    wo["p"] = static_cast<double>(w.probability);
    words.as_array().push_back(std::move(wo));
  }
  o["words"] = std::move(words);
  return o;
}

tx::json::Value to_json(const tx::stt::Transcript& t) {
  tx::json::Value o = tx::json::Value::object();
  o["version"] = 1;
  o["language"] = t.language;
  o["durationSec"] = t.duration_sec;
  o["createdAt"] = t.created_at.empty() ? tx::now_iso8601_utc() : t.created_at;
  if (!t.model.empty()) o["model"] = t.model;
  tx::json::Value segs = tx::json::Value::array();
  for (const auto& s : t.segments) segs.as_array().push_back(to_json(s));
  o["segments"] = std::move(segs);
  return o;
}

tx::json::Value to_json(const tx::audio::SilenceResult& s) {
  tx::json::Value o = tx::json::Value::object();
  o["durationSec"] = s.duration_sec;
  o["noiseFloorDb"] = s.noise_floor_db;
  o["thresholdDb"] = s.threshold_db;
  tx::json::Value ranges = tx::json::Value::array();
  for (const auto& r : s.ranges) {
    tx::json::Value ro = tx::json::Value::object();
    ro["startSec"] = r.start_sec;
    ro["endSec"] = r.end_sec;
    ro["kind"] = r.kind;
    ro["meanDb"] = r.mean_db;
    ro["confidence"] = r.confidence;
    ranges.as_array().push_back(std::move(ro));
  }
  o["ranges"] = std::move(ranges);

  tx::json::Value env = tx::json::Value::object();
  env["hopMs"] = s.envelope_hop_ms;
  tx::json::Value dbs = tx::json::Value::array();
  dbs.as_array().reserve(s.envelope_db.size());
  for (float d : s.envelope_db) dbs.as_array().emplace_back(static_cast<double>(d));
  env["db"] = std::move(dbs);
  o["envelope"] = std::move(env);
  return o;
}

tx::json::Value to_json(const tx::vision::TrackFrameOutput& f) {
  tx::json::Value o = tx::json::Value::object();
  o["frame"] = f.frame;
  o["timeSec"] = f.time_sec;
  o["ok"] = f.ok;
  o["confidence"] = static_cast<double>(f.confidence);
  if (f.point_norm) {
    tx::json::Value pt = tx::json::Value::array();
    pt.as_array().emplace_back(static_cast<double>(f.point_norm->x));
    pt.as_array().emplace_back(static_cast<double>(f.point_norm->y));
    o["point"] = std::move(pt);
  }
  if (f.quad_norm) {
    tx::json::Value q = tx::json::Value::array();
    for (const auto& p : *f.quad_norm) {
      tx::json::Value pt = tx::json::Value::array();
      pt.as_array().emplace_back(static_cast<double>(p.x));
      pt.as_array().emplace_back(static_cast<double>(p.y));
      q.as_array().push_back(std::move(pt));
    }
    o["quad"] = std::move(q);
  }
  if (f.similarity) {
    tx::json::Value s = tx::json::Value::object();
    s["tx"] = f.similarity->tx;
    s["ty"] = f.similarity->ty;
    s["rot"] = f.similarity->rot;
    s["scale"] = f.similarity->scale;
    o["similarity"] = std::move(s);
  }
  if (f.homography_norm) {
    tx::json::Value h = tx::json::Value::array();
    for (double v : *f.homography_norm) h.as_array().emplace_back(v);
    o["homography"] = std::move(h);
  }
  return o;
}

tx::json::Value to_json(const JobStatusWire& j) {
  tx::json::Value o = tx::json::Value::object();
  o["jobId"] = j.job_id;
  o["kind"] = j.kind;
  o["state"] = j.state;
  o["progress"] = j.progress;
  if (!j.stage.empty()) o["stage"] = j.stage;
  if (j.eta_ms >= 0) o["etaMs"] = j.eta_ms;
  if (!j.error_code.empty()) {
    tx::json::Value err = tx::json::Value::object();
    err["code"] = j.error_code;
    err["message"] = j.error_message;
    o["error"] = std::move(err);
  }
  return o;
}

Result<tx::audio::AudioEdl> parse_audio_edl(const tx::json::Value& v, bool allow_unc) {
  if (!v.is_object()) return make_error("BAD_REQUEST", "EDL must be an object");
  tx::audio::AudioEdl edl;
  if (auto* sr = v.find("sampleRate")) edl.sample_rate = static_cast<int>(sr->as_int(48000));
  if (const auto* range = v.find("range"); range && range->is_object()) {
    constexpr double kTicksPerSec = 254016000000.0;
    if (auto* st = range->find("startTicks")) {
      if (st->is_string()) {
        try {
          edl.range_start_sec = std::stod(st->as_string()) / kTicksPerSec;
        } catch (...) {
          return make_error("BAD_REQUEST", "Invalid startTicks value in EDL range");
        }
      } else {
        edl.range_start_sec = st->as_number(0.0);
      }
    }
    if (auto* et = range->find("endTicks")) {
      if (et->is_string()) {
        try {
          edl.range_end_sec = std::stod(et->as_string()) / kTicksPerSec;
        } catch (...) {
          return make_error("BAD_REQUEST", "Invalid endTicks value in EDL range");
        }
      } else {
        edl.range_end_sec = et->as_number(0.0);
      }
    }
    if (auto* ss = range->find("startSec")) edl.range_start_sec = ss->as_number(edl.range_start_sec);
    if (auto* es = range->find("endSec")) edl.range_end_sec = es->as_number(edl.range_end_sec);
  }
  if (const auto* clips = v.find("clips"); clips && clips->is_array()) {
    for (const auto& c : clips->as_array()) {
      if (!c.is_object()) continue;
      tx::audio::EdlClip clip;
      const std::string raw_path = c.find("mediaPath") ? c.find("mediaPath")->as_string_or("") : "";
      auto p = tx::fs::validate_payload_path(raw_path, allow_unc);
      if (!p) return p.error();
      clip.media_path = std::move(p.value());
      if (auto* x = c.find("srcInSec")) clip.src_in_sec = x->as_number(0.0);
      if (auto* x = c.find("srcOutSec")) clip.src_out_sec = x->as_number(0.0);
      if (auto* x = c.find("timelineStartSec")) clip.timeline_start_sec = x->as_number(0.0);
      if (auto* x = c.find("timelineEndSec")) clip.timeline_end_sec = x->as_number(0.0);
      if (auto* x = c.find("speed")) clip.speed = x->as_number(1.0);
      if (auto* x = c.find("gainDb")) clip.gain_db = x->as_number(0.0);
      if (auto* x = c.find("trackIndex")) clip.track_index = static_cast<int>(x->as_int(0));
      if (auto* x = c.find("channel")) clip.channel = x->as_string_or("mix");
      edl.clips.push_back(std::move(clip));
    }
  }
  return edl;
}

} // namespace tx::helper::api
