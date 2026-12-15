// spec: NATIVE_STACK §4.2, §4.4 (WhisperEngine with DTW/flash-attn exclusivity & GPU->CPU fallback)
#include "tx/stt/whisper_engine.hpp"

#include <algorithm>
#include <cmath>
#include <mutex>
#include <thread>

#include "tx/base/log.hpp"
#include "tx/base/strings.hpp"
#include "tx/stt/chunker.hpp"
#include "tx/stt/vad.hpp"
#include "tx/stt/word_assembler.hpp"

#if defined(TX_HAVE_WHISPER)
#include "ggml-backend.h"
#include "whisper.h"
#endif

namespace tx::stt {

namespace {
#if defined(TX_HAVE_WHISPER)
void whisper_ggml_log_cb(ggml_log_level level, const char* text, void*) {
  if (!text) return;
  std::string msg(text);
  while (!msg.empty() && (msg.back() == '\n' || msg.back() == '\r')) msg.pop_back();
  if (msg.empty()) return;
  if (level == GGML_LOG_LEVEL_ERROR) {
    tx::log::warn("[whisper] " + msg);
  } else {
    tx::log::debug("[whisper] " + msg);
  }
}

void install_whisper_log_redirect() {
  static std::once_flag once;
  std::call_once(once, []() {
    whisper_log_set(whisper_ggml_log_cb, nullptr);
    ggml_log_set(whisper_ggml_log_cb, nullptr);
  });
}

whisper_context_params make_whisper_ctx_params(const EngineOptions& opts, bool use_gpu) {
  whisper_context_params p = whisper_context_default_params();
  p.use_gpu = use_gpu;
  p.gpu_device = opts.gpu_index;
  p.dtw_token_timestamps = opts.dtw;
  if (opts.dtw) {
    switch (opts.kind) {
      case ModelKind::Fast:
        p.dtw_aheads_preset = WHISPER_AHEADS_LARGE_V3_TURBO;
        break;
      case ModelKind::Precise:
        p.dtw_aheads_preset = WHISPER_AHEADS_LARGE_V3;
        break;
      case ModelKind::DevTiny:
        p.dtw_aheads_preset = WHISPER_AHEADS_TINY_EN;
        break;
    }
  }
  // DTW and flash attention are mutually exclusive in whisper.cpp (NATIVE_STACK §4.2)
  p.flash_attn = (!opts.dtw) && use_gpu;
  return p;
}
#endif
} // namespace

void init_backends(const std::filesystem::path& exe_dir) {
#if defined(TX_HAVE_WHISPER)
  install_whisper_log_redirect();
#endif
#if defined(TX_HAVE_WHISPER) && defined(TX_GGML_BACKEND_DL)
  static std::once_flag once;
  std::call_once(once, [&]() {
    const std::string dir = tx::path_to_utf8(exe_dir);
    tx::log::info("Loading ggml dynamic backends from executable directory");
    ggml_backend_load_all_from_path(dir.c_str());
  });
#else
  (void)exe_dir;
#endif
}

std::vector<GpuInfo> enumerate_gpus() {
  std::vector<GpuInfo> gpus;
#if defined(TX_HAVE_WHISPER)
  const size_t count = ggml_backend_dev_count();
  for (size_t i = 0; i < count; ++i) {
    ggml_backend_dev_t dev = ggml_backend_dev_get(i);
    if (!dev) continue;
    const auto type = ggml_backend_dev_type(dev);
    if (type == GGML_BACKEND_DEVICE_TYPE_GPU) {
      GpuInfo info;
      const char* desc = ggml_backend_dev_description(dev);
      const char* name = ggml_backend_dev_name(dev);
      info.name = desc ? desc : (name ? name : "GPU");
      const std::string lname = tx::to_lower_ascii(name ? name : "");
      info.backend = (lname.find("metal") != std::string::npos) ? "metal" : "vulkan";
      size_t free_mem = 0;
      size_t total_mem = 0;
      ggml_backend_dev_memory(dev, &free_mem, &total_mem);
      info.vram_mb = static_cast<int>(total_mem / (1024ULL * 1024ULL));
      gpus.push_back(std::move(info));
    }
  }
#endif
  return gpus;
}

std::string whisper_version_string() {
#if defined(TEXTHER_WHISPER_VERSION)
  return TEXTHER_WHISPER_VERSION;
#else
  return "1.7.6";
#endif
}

struct WhisperEngine::Impl {
#if defined(TX_HAVE_WHISPER)
  whisper_context* ctx = nullptr;
#endif
};

WhisperEngine::WhisperEngine() : impl_(std::make_unique<Impl>()) {}

WhisperEngine::~WhisperEngine() {
#if defined(TX_HAVE_WHISPER)
  if (impl_ && impl_->ctx) {
    whisper_free(impl_->ctx);
    impl_->ctx = nullptr;
  }
#endif
}

Result<std::unique_ptr<WhisperEngine>> WhisperEngine::load(const EngineOptions& opts) {
  if (opts.model.empty() || !std::filesystem::exists(opts.model)) {
    return make_error("MODEL_MISSING", "Whisper model file does not exist");
  }

#if defined(TX_HAVE_WHISPER)
  install_whisper_log_redirect();
  auto make_params = [&](bool use_gpu) -> whisper_context_params {
    return make_whisper_ctx_params(opts, use_gpu);
  };

  const std::string model_utf8 = tx::path_to_utf8(opts.model);
  const bool want_gpu = (opts.device != Device::Cpu);
  whisper_context* ctx = nullptr;
  bool fell_back = false;
  bool using_gpu = false;

  if (want_gpu) {
    const auto gpus = enumerate_gpus();
    if (!gpus.empty() && opts.gpu_index >= 0 && static_cast<size_t>(opts.gpu_index) < gpus.size()) {
      auto p = make_params(true);
      ctx = whisper_init_from_file_with_params(model_utf8.c_str(), p);
      if (ctx) {
        using_gpu = true;
      } else {
        tx::log::warn("GPU whisper context initialization failed; falling back to CPU");
        fell_back = true;
      }
    } else if (opts.device == Device::Gpu) {
      tx::log::warn("Requested GPU index unavailable; falling back to CPU");
      fell_back = true;
    }
  }

  if (!ctx) {
    auto p = make_params(false);
    ctx = whisper_init_from_file_with_params(model_utf8.c_str(), p);
    if (!ctx) {
      return make_error("INTERNAL", "Failed to initialize whisper.cpp context on CPU");
    }
  }

  auto engine = std::unique_ptr<WhisperEngine>(new WhisperEngine());
  engine->impl_->ctx = ctx;
  engine->opts_ = opts;
  engine->backend_.fell_back_to_cpu = fell_back;
  engine->backend_.used_dtw = opts.dtw;
  engine->backend_.used_flash_attn = (!opts.dtw) && using_gpu;
  if (using_gpu) {
    const auto gpus = enumerate_gpus();
    if (opts.gpu_index >= 0 && static_cast<size_t>(opts.gpu_index) < gpus.size()) {
      engine->backend_.backend = gpus[static_cast<size_t>(opts.gpu_index)].backend;
      engine->backend_.device_name = gpus[static_cast<size_t>(opts.gpu_index)].name;
    } else {
      engine->backend_.backend = "vulkan";
      engine->backend_.device_name = "GPU";
    }
  } else {
    engine->backend_.backend = "cpu";
    engine->backend_.device_name = "CPU";
  }

  tx::log::info("WhisperEngine loaded backend=" + engine->backend_.backend +
                " dtw=" + (engine->backend_.used_dtw ? "on" : "off") +
                " flash_attn=" + (engine->backend_.used_flash_attn ? "on" : "off") +
                (fell_back ? " (GPU->CPU fallback)" : ""));
  return engine;
#else
  (void)opts;
  return make_error("UNSUPPORTED", "whisper.cpp was not compiled into this build");
#endif
}

Result<Transcript> WhisperEngine::transcribe(std::span<const float> pcm16k_mono,
                                             double timeline_offset_sec,
                                             const TranscribeOptions& opts,
                                             const std::function<void(Progress)>& on_progress,
                                             const std::function<void(std::span<const Segment>)>& on_segments,
                                             const CancelToken& cancel) {
  if (cancel.requested()) return make_error("CANCELLED", "Transcription cancelled");

#if defined(TX_HAVE_WHISPER)
  if (!impl_ || !impl_->ctx) return make_error("INTERNAL", "WhisperEngine not loaded");

  Transcript result;
  result.duration_sec = static_cast<double>(pcm16k_mono.size()) / 16000.0;
  result.language = (opts.language.empty() || opts.language == "auto") ? "en" : opts.language;

  if (pcm16k_mono.empty()) return result;

  const unsigned hw = std::max(1u, std::thread::hardware_concurrency());
  const int n_threads = opts_.threads > 0 ? opts_.threads : std::max(1, static_cast<int>(hw) - 1);

  // Load Silero VAD context ONCE per transcribe() call (avoids reloading per chunk or running twice).
  struct VadCtxGuard {
    whisper_vad_context* ptr = nullptr;
    ~VadCtxGuard() {
      if (ptr) whisper_vad_free(ptr);
    }
  } vad_ctx;

  const bool have_vad_file = opts_.vad_model.has_value() && std::filesystem::exists(*opts_.vad_model);
  if ((opts.vad.enabled || result.duration_sec > 20.0 * 60.0) && have_vad_file) {
    const std::string vad_path_str = tx::path_to_utf8(*opts_.vad_model);
    whisper_vad_context_params vctx_params = whisper_vad_default_context_params();
    vctx_params.use_gpu = false;
    vctx_params.n_threads = std::min(n_threads, 4);
    vad_ctx.ptr = whisper_vad_init_from_file_with_params(vad_path_str.c_str(), vctx_params);
  }

  struct SpeechSpan {
    size_t start_sample;
    size_t end_sample;
  };

  auto build_merged_spans = [&](whisper_vad_segments* vsegs, size_t slice_size) {
    std::vector<SpeechSpan> out;
    const int nv = whisper_vad_segments_n_segments(vsegs);
    constexpr size_t kMergeGapSamples = 16000 / 2;   // 0.5 s gap merge for natural phrasing
    constexpr size_t kMaxSpanSamples = 16000 * 28;   // keep each VAD span <= 28 s
    for (int vi = 0; vi < nv; ++vi) {
      const float t0_cs = whisper_vad_segments_get_segment_t0(vsegs, vi);
      const float t1_cs = whisper_vad_segments_get_segment_t1(vsegs, vi);
      size_t s0 = static_cast<size_t>(
          std::clamp<long long>(std::llround(static_cast<double>(t0_cs) * 160.0), 0, static_cast<long long>(slice_size)));
      const size_t s1 = static_cast<size_t>(
          std::clamp<long long>(std::llround(static_cast<double>(t1_cs) * 160.0), static_cast<long long>(s0), static_cast<long long>(slice_size)));
      if (s1 <= s0) continue;
      if (!out.empty() && s0 <= out.back().end_sample + kMergeGapSamples &&
          (s1 - out.back().start_sample) <= kMaxSpanSamples) {
        out.back().end_sample = std::max(out.back().end_sample, s1);
      } else {
        if (!out.empty() && s0 < out.back().end_sample) {
          s0 = out.back().end_sample;
        }
        if (s1 > s0) {
          out.push_back(SpeechSpan{s0, s1});
        }
      }
    }
    return out;
  };

  auto make_vad_params = [&]() {
    whisper_vad_params vp = whisper_vad_default_params();
    vp.threshold = opts.vad.threshold;
    vp.min_speech_duration_ms = opts.vad.min_speech_ms;
    vp.min_silence_duration_ms = opts.vad.min_silence_ms;
    vp.speech_pad_ms = std::max(opts.vad.speech_pad_ms, 80);
    vp.max_speech_duration_s = opts.vad.max_speech_sec;
    return vp;
  };

  // Plan non-overlapping chunks for audio > 20 min (NATIVE_STACK §4.4)
  std::vector<float> vad_probs;
  std::vector<SpeechSpan> global_vad_spans;
  bool have_global_vad_spans = false;
  if (result.duration_sec > 20.0 * 60.0) {
    if (vad_ctx.ptr &&
        whisper_vad_detect_speech(vad_ctx.ptr, pcm16k_mono.data(), static_cast<int>(pcm16k_mono.size()))) {
      const int n = whisper_vad_n_probs(vad_ctx.ptr);
      const float* p = whisper_vad_probs(vad_ctx.ptr);
      if (p && n > 0) vad_probs.assign(p, p + n);
      if (opts.vad.enabled) {
        const auto vp = make_vad_params();
        if (whisper_vad_segments* vsegs = whisper_vad_segments_from_probs(vad_ctx.ptr, vp)) {
          global_vad_spans = build_merged_spans(vsegs, pcm16k_mono.size());
          have_global_vad_spans = true;
          whisper_vad_free_segments(vsegs);
        }
      }
    } else {
      auto vp = compute_vad_probabilities(pcm16k_mono, std::filesystem::path{}, opts.vad);
      if (vp) vad_probs = std::move(vp.value());
    }
  }
  const auto chunks = plan_audio_chunks(pcm16k_mono.size(), vad_probs);
  std::vector<whisper_token> prev_prompt_tokens;
  int next_seg_id = 0;
  double global_prev_end_sec = -1.0;
  double partial_prev_end_sec = -1.0;

  bool detected_lang_locked = !(opts.language.empty() || opts.language == "auto");

  for (size_t ci = 0; ci < chunks.size(); ++ci) {
    if (cancel.requested()) return make_error("CANCELLED", "Transcription cancelled");
    const auto& ch = chunks[ci];
    const auto slice = pcm16k_mono.subspan(ch.start_sample, ch.end_sample - ch.start_sample);

    // Run Silero VAD explicitly into original-timeline sub-slices instead of wparams.vad=true,
    // because whisper.cpp 1.7.6 returns unmapped compressed-buffer token t0/t1/t_dtw when wparams.vad=true.
    std::vector<SpeechSpan> spans;
    if (opts.vad.enabled && have_global_vad_spans) {
      for (const auto& gs : global_vad_spans) {
        if (gs.end_sample <= ch.start_sample || gs.start_sample >= ch.end_sample) continue;
        size_t s0 = std::max(gs.start_sample, ch.start_sample) - ch.start_sample;
        const size_t s1 = std::min(gs.end_sample, ch.end_sample) - ch.start_sample;
        if (!spans.empty() && s0 < spans.back().end_sample) s0 = spans.back().end_sample;
        if (s1 > s0) spans.push_back(SpeechSpan{s0, s1});
      }
    } else if (opts.vad.enabled && vad_ctx.ptr) {
      const auto vp = make_vad_params();
      if (whisper_vad_segments* vsegs =
              whisper_vad_segments_from_samples(vad_ctx.ptr, vp, slice.data(), static_cast<int>(slice.size()))) {
        spans = build_merged_spans(vsegs, slice.size());
        whisper_vad_free_segments(vsegs);
      } else {
        spans.push_back(SpeechSpan{0, slice.size()});
      }
    } else {
      spans.push_back(SpeechSpan{0, slice.size()});
    }

    const double chunk_base_frac = ch.start_sec / std::max(0.001, result.duration_sec);
    const double chunk_total_weight = (ch.end_sec - ch.start_sec) / std::max(0.001, result.duration_sec);
    size_t total_span_samples = 0;
    for (const auto& sp : spans) total_span_samples += (sp.end_sample - sp.start_sample);
    size_t done_span_samples = 0;

    for (size_t si = 0; si < spans.size(); ++si) {
      if (cancel.requested()) return make_error("CANCELLED", "Transcription cancelled");
      const auto& sp = spans[si];
      const auto sub_slice = slice.subspan(sp.start_sample, sp.end_sample - sp.start_sample);
      const double span_offset_sec = timeline_offset_sec + ch.start_sec + (static_cast<double>(sp.start_sample) / 16000.0);
      const double span_duration_sec = static_cast<double>(sub_slice.size()) / 16000.0;

      const auto strategy = (opts.beam_size > 1) ? WHISPER_SAMPLING_BEAM_SEARCH : WHISPER_SAMPLING_GREEDY;
      whisper_full_params wparams = whisper_full_default_params(strategy);
      if (opts.beam_size > 1) {
        wparams.beam_search.beam_size = opts.beam_size;
      } else {
        wparams.greedy.best_of = opts.best_of;
      }

      const bool is_auto_lang = !detected_lang_locked;
      wparams.language = is_auto_lang ? "auto" : result.language.c_str();
      wparams.detect_language = false;
      wparams.translate = opts.translate;
      wparams.token_timestamps = true;
      wparams.no_timestamps = false;
      wparams.print_special = false;
      wparams.print_progress = false;
      wparams.print_realtime = false;
      wparams.print_timestamps = false;
      wparams.suppress_blank = true;
      wparams.suppress_nst = true;
      wparams.temperature = 0.0f;
      wparams.temperature_inc = 0.2f;
      wparams.entropy_thold = 2.4f;
      wparams.logprob_thold = -1.0f;
      wparams.no_speech_thold = 0.6f;
      wparams.n_threads = n_threads;
      wparams.vad = false;

      if (!opts.initial_prompt.empty() && prev_prompt_tokens.empty()) {
        wparams.initial_prompt = opts.initial_prompt.c_str();
      }
      if (!prev_prompt_tokens.empty()) {
        wparams.prompt_tokens = prev_prompt_tokens.data();
        wparams.prompt_n_tokens = static_cast<int>(prev_prompt_tokens.size());
      }

      const double span_start_frac =
          chunk_base_frac + chunk_total_weight * (static_cast<double>(done_span_samples) / std::max<double>(1.0, static_cast<double>(total_span_samples)));
      const double span_weight =
          chunk_total_weight * (static_cast<double>(sub_slice.size()) / std::max<double>(1.0, static_cast<double>(total_span_samples)));

      struct CallbackCtx {
        const CancelToken* cancel;
        const std::function<void(Progress)>* on_progress;
        const std::function<void(std::span<const Segment>)>* on_segments;
        double chunk_start_frac;
        double chunk_weight;
        double chunk_offset_sec;
        double span_duration_sec;
        bool use_dtw;
        bool emit_partial;
        std::string lang;
        int* next_seg_id;
        double* partial_prev_end_sec;
      };

      CallbackCtx cb_ctx{
          &cancel,
          &on_progress,
          &on_segments,
          span_start_frac,
          span_weight,
          span_offset_sec,
          span_duration_sec,
          backend_.used_dtw,
          opts.emit_partial,
          result.language,
          &next_seg_id,
          &partial_prev_end_sec,
      };

      wparams.abort_callback = [](void* ud) -> bool {
        return static_cast<CallbackCtx*>(ud)->cancel->requested();
      };
      wparams.abort_callback_user_data = &cb_ctx;

      wparams.encoder_begin_callback = [](whisper_context*, whisper_state*, void* ud) -> bool {
        return !static_cast<CallbackCtx*>(ud)->cancel->requested();
      };
      wparams.encoder_begin_callback_user_data = &cb_ctx;

      wparams.progress_callback = [](whisper_context*, whisper_state*, int progress, void* ud) {
        auto* c = static_cast<CallbackCtx*>(ud);
        if (c->on_progress && *c->on_progress) {
          const float frac = static_cast<float>(
              std::clamp(c->chunk_start_frac + c->chunk_weight * (static_cast<double>(progress) / 100.0), 0.0, 1.0));
          (*c->on_progress)(Progress{frac, "transcribing"});
        }
      };
      wparams.progress_callback_user_data = &cb_ctx;

      wparams.new_segment_callback = [](whisper_context* cctx, whisper_state*, int n_new, void* ud) {
        auto* c = static_cast<CallbackCtx*>(ud);
        if (!c->emit_partial || !c->on_segments || !(*c->on_segments)) return;
        const int n_total = whisper_full_n_segments(cctx);
        const int start_i = std::max(0, n_total - n_new);
        const whisper_token eot = whisper_token_eot(cctx);
        std::vector<Segment> batch;
        for (int i = start_i; i < n_total; ++i) {
          RawSegment raw;
          raw.t0 = whisper_full_get_segment_t0(cctx, i);
          raw.t1 = whisper_full_get_segment_t1(cctx, i);
          const int nt = whisper_full_n_tokens(cctx, i);
          for (int j = 0; j < nt; ++j) {
            const auto td = whisper_full_get_token_data(cctx, i, j);
            const char* txt = whisper_full_get_token_text(cctx, i, j);
            RawToken rt;
            rt.id = td.id;
            rt.text = txt ? txt : "";
            rt.t0 = td.t0;
            rt.t1 = td.t1;
            rt.t_dtw = td.t_dtw;
            rt.p = td.p;
            rt.is_special = (td.id >= eot);
            raw.tokens.push_back(std::move(rt));
          }
          AssembleOptions aopts;
          aopts.language = c->lang;
          aopts.use_dtw = c->use_dtw;
          aopts.timeline_offset_sec = c->chunk_offset_sec;
          aopts.max_local_sec = c->span_duration_sec;
          aopts.prev_end_sec = c->partial_prev_end_sec;
          auto seg = assemble_segment(raw, *c->next_seg_id, aopts);
          if (!seg.words.empty()) {
            ++(*c->next_seg_id);
            batch.push_back(std::move(seg));
          }
        }
        if (!batch.empty()) (*c->on_segments)(batch);
      };
      wparams.new_segment_callback_user_data = &cb_ctx;

      const int saved_next_seg_id = next_seg_id;
      const double saved_partial_prev_end = partial_prev_end_sec;

      int rc = whisper_full(impl_->ctx, wparams, sub_slice.data(), static_cast<int>(sub_slice.size()));
      if (cancel.requested()) return make_error("CANCELLED", "Transcription cancelled");
      if (rc != 0 && backend_.backend != "cpu" && opts_.device != Device::Cpu) {
        tx::log::warn("whisper_full failed on GPU (rc=" + std::to_string(rc) + "); falling back to CPU and retrying span");
        const auto cpu_params = make_whisper_ctx_params(opts_, false);
        const std::string model_utf8 = tx::path_to_utf8(opts_.model);
        if (whisper_context* cpu_ctx = whisper_init_from_file_with_params(model_utf8.c_str(), cpu_params)) {
          whisper_free(impl_->ctx);
          impl_->ctx = cpu_ctx;
          backend_.backend = "cpu";
          backend_.device_name = "CPU";
          backend_.fell_back_to_cpu = true;
          backend_.used_flash_attn = false;
          next_seg_id = saved_next_seg_id;
          partial_prev_end_sec = saved_partial_prev_end;
          rc = whisper_full(impl_->ctx, wparams, sub_slice.data(), static_cast<int>(sub_slice.size()));
          if (cancel.requested()) return make_error("CANCELLED", "Transcription cancelled");
        }
      }
      if (rc != 0) return make_error("INTERNAL", "whisper_full failed with code " + std::to_string(rc));

      if (is_auto_lang) {
        const int lang_id = whisper_full_lang_id(impl_->ctx);
        if (const char* ls = whisper_lang_str(lang_id)) {
          result.language = ls;
          detected_lang_locked = true;
        }
      }

      const int n_segs = whisper_full_n_segments(impl_->ctx);
      const whisper_token eot = whisper_token_eot(impl_->ctx);
      std::vector<whisper_token> span_text_tokens;
      for (int i = 0; i < n_segs; ++i) {
        RawSegment raw;
        raw.t0 = whisper_full_get_segment_t0(impl_->ctx, i);
        raw.t1 = whisper_full_get_segment_t1(impl_->ctx, i);
        const int nt = whisper_full_n_tokens(impl_->ctx, i);
        for (int j = 0; j < nt; ++j) {
          const auto td = whisper_full_get_token_data(impl_->ctx, i, j);
          const char* txt = whisper_full_get_token_text(impl_->ctx, i, j);
          RawToken rt;
          rt.id = td.id;
          rt.text = txt ? txt : "";
          rt.t0 = td.t0;
          rt.t1 = td.t1;
          rt.t_dtw = td.t_dtw;
          rt.p = td.p;
          rt.is_special = (td.id >= eot);
          if (!rt.is_special) span_text_tokens.push_back(td.id);
          raw.tokens.push_back(std::move(rt));
        }
        AssembleOptions aopts;
        aopts.language = result.language;
        aopts.use_dtw = backend_.used_dtw;
        aopts.timeline_offset_sec = span_offset_sec;
        aopts.max_local_sec = span_duration_sec;
        aopts.prev_end_sec = &global_prev_end_sec;
        auto seg = assemble_segment(raw, static_cast<int>(result.segments.size()), aopts);
        if (!seg.words.empty()) result.segments.push_back(std::move(seg));
      }
      next_seg_id = static_cast<int>(result.segments.size());
      partial_prev_end_sec = global_prev_end_sec;

      // Keep last 64 text tokens as continuity prompt for the next span/chunk
      if (!span_text_tokens.empty()) {
        prev_prompt_tokens.clear();
        const size_t keep = std::min<size_t>(64, span_text_tokens.size());
        prev_prompt_tokens.insert(prev_prompt_tokens.end(),
                                  span_text_tokens.end() - static_cast<std::ptrdiff_t>(keep),
                                  span_text_tokens.end());
      }
      done_span_samples += sub_slice.size();
    }
  }

  if (on_progress) on_progress(Progress{1.0f, "done"});
  return result;
#else
  (void)pcm16k_mono;
  (void)timeline_offset_sec;
  (void)opts;
  (void)on_progress;
  (void)on_segments;
  return make_error("UNSUPPORTED", "whisper.cpp was not compiled into this build");
#endif
}

} // namespace tx::stt
