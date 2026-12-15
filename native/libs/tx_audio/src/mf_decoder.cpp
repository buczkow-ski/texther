// spec: NATIVE_STACK §5.1, §12 (Windows Media Foundation IMFSourceReader decoder)
#include "tx/audio/mf_decoder.hpp"

#include <algorithm>
#include <cstring>
#include <mutex>
#include <vector>

#include "tx/base/strings.hpp"

#if defined(_WIN32) && defined(TX_HAVE_MF)
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mferror.h>
#endif

namespace tx::audio {

struct MfDecoder::Impl {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  IMFSourceReader* reader = nullptr;
  DWORD stream_index = static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM);
  std::vector<float> pending;
  size_t pending_offset = 0;
  double cursor_sec = 0.0;
  double target_seek_sec = -1.0;
  bool com_inited = false;

  Result<void> refresh_media_type(AudioInfo& info) {
    IMFMediaType* actual = nullptr;
    HRESULT hr = reader->GetCurrentMediaType(stream_index, &actual);
    if (FAILED(hr) || !actual) {
      return make_error("DECODE_FAILED", "Failed to query MF current audio media type");
    }
    UINT32 sr = 48000;
    UINT32 ch = 2;
    actual->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &sr);
    actual->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &ch);
    actual->Release();
    if (sr == 0 || ch == 0) {
      return make_error("DECODE_FAILED", "Invalid MF audio stream format");
    }
    info.sample_rate = static_cast<int>(sr);
    info.channels = static_cast<int>(ch);
    return ok();
  }
#endif
};

MfDecoder::MfDecoder() : impl_(std::make_unique<Impl>()) {}

MfDecoder::~MfDecoder() {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  if (impl_) {
    if (impl_->reader) {
      impl_->reader->Release();
      impl_->reader = nullptr;
    }
    if (impl_->com_inited) {
      CoUninitialize();
    }
  }
#endif
}

Result<AudioInfo> MfDecoder::open(const std::filesystem::path& path, int stream) {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  static std::once_flag mf_once;
  static HRESULT mf_hr = S_OK;
  std::call_once(mf_once, []() { mf_hr = MFStartup(MF_VERSION, MFSTARTUP_LITE); });
  if (FAILED(mf_hr)) return make_error("DECODE_FAILED", "MFStartup failed");

  if (!impl_->com_inited) {
    const HRESULT co_hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    impl_->com_inited = (co_hr == S_OK || co_hr == S_FALSE);
  }
  if (impl_->reader) {
    impl_->reader->Release();
    impl_->reader = nullptr;
  }

  const std::wstring wpath = path.wstring();
  HRESULT hr = MFCreateSourceReaderFromURL(wpath.c_str(), nullptr, &impl_->reader);
  if (FAILED(hr) || !impl_->reader) {
    return make_error("DECODE_FAILED", "MFCreateSourceReaderFromURL failed", path_to_utf8(path));
  }

  // Resolve the Nth audio stream when stream >= 0
  DWORD selected_stream = static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM);
  if (stream >= 0) {
    int audio_found = 0;
    bool matched = false;
    for (DWORD idx = 0; idx < 256; ++idx) {
      IMFMediaType* native_mt = nullptr;
      const HRESULT ghr = impl_->reader->GetNativeMediaType(idx, 0, &native_mt);
      if (ghr == MF_E_INVALIDSTREAMNUMBER) break;
      if (FAILED(ghr) || !native_mt) continue;
      GUID major{};
      const bool is_audio = SUCCEEDED(native_mt->GetGUID(MF_MT_MAJOR_TYPE, &major)) && (major == MFMediaType_Audio);
      native_mt->Release();
      if (is_audio) {
        if (audio_found == stream) {
          selected_stream = idx;
          matched = true;
          break;
        }
        ++audio_found;
      }
    }
    if (!matched && stream > 0) {
      return make_error("DECODE_FAILED", "Requested audio stream index not found: " + std::to_string(stream),
                        path_to_utf8(path));
    }
  }
  impl_->stream_index = selected_stream;

  impl_->reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_ALL_STREAMS), FALSE);
  hr = impl_->reader->SetStreamSelection(impl_->stream_index, TRUE);
  if (FAILED(hr)) {
    return make_error("DECODE_FAILED", "Failed to select MF audio stream");
  }

  IMFMediaType* partial = nullptr;
  hr = MFCreateMediaType(&partial);
  if (FAILED(hr) || !partial) {
    return make_error("DECODE_FAILED", "MFCreateMediaType failed");
  }
  partial->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio);
  partial->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_Float);
  hr = impl_->reader->SetCurrentMediaType(impl_->stream_index, nullptr, partial);
  partial->Release();
  if (FAILED(hr)) {
    return make_error("DECODE_FAILED", "Failed to configure MF float audio output");
  }

  auto mt_res = impl_->refresh_media_type(info_);
  if (!mt_res) return mt_res.error();

  PROPVARIANT var;
  PropVariantInit(&var);
  double duration = 0.0;
  if (SUCCEEDED(impl_->reader->GetPresentationAttribute(static_cast<DWORD>(MF_SOURCE_READER_MEDIASOURCE), MF_PD_DURATION, &var))) {
    if (var.vt == VT_UI8) duration = static_cast<double>(var.uhVal.QuadPart) / 1e7;
    PropVariantClear(&var);
  }

  info_.duration_sec = duration;
  info_.codec = "mf_float";
  info_.decoder_name = "mf";
  impl_->pending.clear();
  impl_->pending_offset = 0;
  impl_->cursor_sec = 0.0;
  impl_->target_seek_sec = -1.0;
  return info_;
#else
  (void)stream;
  return make_error("DECODE_FAILED", "Media Foundation decoder unavailable in this build", path_to_utf8(path));
#endif
}

Result<size_t> MfDecoder::read(std::span<float> interleaved, double& pos_sec) {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  if (!impl_->reader || info_.channels <= 0) return make_error("DECODE_FAILED", "MF decoder not open");
  pos_sec = impl_->cursor_sec;
  size_t max_samples = (interleaved.size() / static_cast<size_t>(info_.channels)) * static_cast<size_t>(info_.channels);
  size_t copied = 0;

  while (copied < max_samples) {
    if (impl_->pending_offset < impl_->pending.size()) {
      const size_t avail = impl_->pending.size() - impl_->pending_offset;
      const size_t take = std::min(avail, max_samples - copied);
      std::memcpy(interleaved.data() + copied, impl_->pending.data() + impl_->pending_offset, take * sizeof(float));
      copied += take;
      impl_->pending_offset += take;
      if (impl_->pending_offset == impl_->pending.size()) {
        impl_->pending.clear();
        impl_->pending_offset = 0;
      }
      continue;
    }

    DWORD flags = 0;
    LONGLONG ts = 0;
    IMFSample* sample = nullptr;
    HRESULT hr = impl_->reader->ReadSample(impl_->stream_index, 0, nullptr, &flags, &ts, &sample);
    if (FAILED(hr)) return make_error("DECODE_FAILED", "MF ReadSample failed");

    if (flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED) {
      const int old_ch = info_.channels;
      auto mt_res = impl_->refresh_media_type(info_);
      if (!mt_res) {
        if (sample) sample->Release();
        return mt_res.error();
      }
      if (copied > 0 && info_.channels != old_ch) {
        // Return already-decoded frames with old channel count before emitting new layout
        if (sample) sample->Release();
        const size_t frames = copied / static_cast<size_t>(old_ch);
        impl_->cursor_sec += static_cast<double>(frames) / static_cast<double>(info_.sample_rate);
        return frames;
      }
      max_samples = (interleaved.size() / static_cast<size_t>(info_.channels)) * static_cast<size_t>(info_.channels);
    }

    if (flags & MF_SOURCE_READERF_ENDOFSTREAM) {
      if (sample) sample->Release();
      break;
    }
    if (!sample) continue;

    IMFMediaBuffer* buf = nullptr;
    hr = sample->ConvertToContiguousBuffer(&buf);
    sample->Release();
    if (FAILED(hr) || !buf) continue;

    BYTE* data = nullptr;
    DWORD len = 0;
    if (SUCCEEDED(buf->Lock(&data, nullptr, &len)) && data && len > 0) {
      const size_t floats = len / sizeof(float);
      const size_t ch = static_cast<size_t>(std::max(1, info_.channels));
      const size_t sample_frames = floats / ch;
      size_t skip_frames = 0;
      bool drop_entire = false;

      if (impl_->target_seek_sec >= 0.0 && info_.sample_rate > 0 && sample_frames > 0) {
        const double sample_start_sec = static_cast<double>(ts) / 1e7;
        const double sample_dur_sec = static_cast<double>(sample_frames) / static_cast<double>(info_.sample_rate);
        const double sample_end_sec = sample_start_sec + sample_dur_sec;
        if (sample_end_sec <= impl_->target_seek_sec) {
          drop_entire = true;
        } else {
          if (sample_start_sec < impl_->target_seek_sec) {
            const double diff = impl_->target_seek_sec - sample_start_sec;
            skip_frames = static_cast<size_t>(std::llround(diff * static_cast<double>(info_.sample_rate)));
            if (skip_frames >= sample_frames) {
              drop_entire = true;
            }
          }
          if (!drop_entire) {
            impl_->target_seek_sec = -1.0;
          }
        }
      }

      if (!drop_entire && sample_frames > skip_frames) {
        const size_t keep_floats = (sample_frames - skip_frames) * ch;
        impl_->pending.resize(keep_floats);
        std::memcpy(impl_->pending.data(),
                    reinterpret_cast<const float*>(data) + skip_frames * ch,
                    keep_floats * sizeof(float));
        impl_->pending_offset = 0;
      }
      buf->Unlock();
    }
    buf->Release();
  }

  const size_t frames = copied / static_cast<size_t>(info_.channels);
  impl_->cursor_sec += static_cast<double>(frames) / static_cast<double>(info_.sample_rate);
  return frames;
#else
  (void)interleaved;
  (void)pos_sec;
  return make_error("DECODE_FAILED", "Media Foundation decoder unavailable");
#endif
}

Result<void> MfDecoder::seek(double sec) {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  if (!impl_->reader) return make_error("DECODE_FAILED", "MF decoder not open");
  const double clamped = std::max(0.0, sec);
  PROPVARIANT var;
  PropVariantInit(&var);
  var.vt = VT_I8;
  var.hVal.QuadPart = static_cast<LONGLONG>(clamped * 1e7);
  const HRESULT hr = impl_->reader->SetCurrentPosition(GUID_NULL, var);
  PropVariantClear(&var);
  if (FAILED(hr)) return make_error("DECODE_FAILED", "MF seek failed");
  impl_->pending.clear();
  impl_->pending_offset = 0;
  impl_->cursor_sec = clamped;
  impl_->target_seek_sec = clamped;
  return ok();
#else
  (void)sec;
  return make_error("DECODE_FAILED", "Media Foundation decoder unavailable");
#endif
}

#if !defined(__APPLE__)
std::unique_ptr<Decoder> create_platform_audio_decoder() {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  return std::make_unique<MfDecoder>();
#else
  return nullptr;
#endif
}
#endif

} // namespace tx::audio
