// spec: NATIVE_STACK §6.1 (Windows Media Foundation RGB32 frame source respecting MF_MT_DEFAULT_STRIDE)
#include "tx/video/mf_frame_source.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <mutex>

#include "tx/base/strings.hpp"

#if defined(_WIN32) && defined(TX_HAVE_MF)
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#endif

namespace tx::video {

struct MfFrameSource::Impl {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  IMFSourceReader* reader = nullptr;
  int32_t stride = 0;
  int64_t frame_index = 0;
  double target_seek_sec = -1.0;
  bool com_inited = false;

  Result<void> refresh_media_type(VideoInfo& info) {
    IMFMediaType* actual = nullptr;
    HRESULT hr = reader->GetCurrentMediaType(static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM), &actual);
    if (FAILED(hr) || !actual) return make_error("DECODE_FAILED", "Failed to read MF video media type");

    UINT32 w = 0, h = 0;
    MFGetAttributeSize(actual, MF_MT_FRAME_SIZE, &w, &h);
    UINT32 num = 30, den = 1;
    if (SUCCEEDED(MFGetAttributeRatio(actual, MF_MT_FRAME_RATE, &num, &den)) && den > 0) {
      info.fps = static_cast<double>(num) / static_cast<double>(den);
    }
    UINT32 par_num = 1, par_den = 1;
    if (SUCCEEDED(MFGetAttributeRatio(actual, MF_MT_PIXEL_ASPECT_RATIO, &par_num, &par_den)) && par_den > 0) {
      info.pixel_aspect = static_cast<double>(par_num) / static_cast<double>(par_den);
    }
    UINT32 raw_stride = 0;
    if (SUCCEEDED(actual->GetUINT32(MF_MT_DEFAULT_STRIDE, &raw_stride))) {
      stride = static_cast<int32_t>(raw_stride);
    } else {
      LONG computed_stride = 0;
      if (SUCCEEDED(MFGetStrideForBitmapInfoHeader(MFVideoFormat_RGB32.Data1, w, &computed_stride))) {
        stride = static_cast<int32_t>(computed_stride);
      } else {
        stride = static_cast<int32_t>(w * 4U);
      }
    }
    actual->Release();

    if (w == 0 || h == 0) return make_error("DECODE_FAILED", "Invalid MF video dimensions");
    info.width = static_cast<int>(w);
    info.height = static_cast<int>(h);
    return ok();
  }
#endif
};

MfFrameSource::MfFrameSource() : impl_(std::make_unique<Impl>()) {}

MfFrameSource::~MfFrameSource() {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  if (impl_) {
    if (impl_->reader) impl_->reader->Release();
    if (impl_->com_inited) CoUninitialize();
  }
#endif
}

Result<VideoInfo> MfFrameSource::open(const std::filesystem::path& path) {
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

  IMFAttributes* attrs = nullptr;
  MFCreateAttributes(&attrs, 1);
  if (attrs) attrs->SetUINT32(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, TRUE);

  HRESULT hr = MFCreateSourceReaderFromURL(path.wstring().c_str(), attrs, &impl_->reader);
  if (attrs) attrs->Release();
  if (FAILED(hr) || !impl_->reader) {
    return make_error("DECODE_FAILED", "MFCreateSourceReaderFromURL failed for video", tx::path_to_utf8(path));
  }

  impl_->reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_ALL_STREAMS), FALSE);
  impl_->reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM), TRUE);

  IMFMediaType* partial = nullptr;
  hr = MFCreateMediaType(&partial);
  if (FAILED(hr) || !partial) return make_error("DECODE_FAILED", "MFCreateMediaType failed");
  partial->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
  partial->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_RGB32);
  hr = impl_->reader->SetCurrentMediaType(static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM), nullptr, partial);
  partial->Release();
  if (FAILED(hr)) return make_error("DECODE_FAILED", "Failed to configure MF RGB32 output");

  auto mt_res = impl_->refresh_media_type(info_);
  if (!mt_res) return mt_res.error();

  PROPVARIANT var;
  PropVariantInit(&var);
  if (SUCCEEDED(impl_->reader->GetPresentationAttribute(static_cast<DWORD>(MF_SOURCE_READER_MEDIASOURCE), MF_PD_DURATION, &var))) {
    if (var.vt == VT_UI8) info_.duration_sec = static_cast<double>(var.uhVal.QuadPart) / 1e7;
    PropVariantClear(&var);
  }

  info_.decoder_name = "mf";
  impl_->frame_index = 0;
  impl_->target_seek_sec = -1.0;
  return info_;
#else
  return make_error("DECODE_FAILED", "Media Foundation video decoder unavailable", tx::path_to_utf8(path));
#endif
}

Result<void> MfFrameSource::seek(double sec) {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  if (!impl_->reader) return make_error("DECODE_FAILED", "MF video decoder not open");
  PROPVARIANT var;
  PropVariantInit(&var);
  var.vt = VT_I8;
  var.hVal.QuadPart = static_cast<LONGLONG>(std::max(0.0, sec) * 1e7);
  const HRESULT hr = impl_->reader->SetCurrentPosition(GUID_NULL, var);
  PropVariantClear(&var);
  if (FAILED(hr)) return make_error("DECODE_FAILED", "MF video seek failed");
  impl_->target_seek_sec = std::max(0.0, sec);
  impl_->frame_index = static_cast<int64_t>(std::llround(impl_->target_seek_sec * info_.fps));
  return ok();
#else
  (void)sec;
  return make_error("DECODE_FAILED", "MF video decoder unavailable");
#endif
}

Result<std::optional<Frame>> MfFrameSource::next() {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  if (!impl_->reader) return make_error("DECODE_FAILED", "MF video decoder not open");
  const double half_frame = (info_.fps > 0.0) ? (0.5 / info_.fps) : 0.016;

  while (true) {
    DWORD flags = 0;
    LONGLONG ts = 0;
    IMFSample* sample = nullptr;
    HRESULT hr = impl_->reader->ReadSample(static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM), 0, nullptr, &flags, &ts, &sample);
    if (FAILED(hr)) return make_error("DECODE_FAILED", "MF ReadSample failed");

    if (flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED) {
      auto mt_res = impl_->refresh_media_type(info_);
      if (!mt_res) {
        if (sample) sample->Release();
        return mt_res.error();
      }
    }

    if (flags & MF_SOURCE_READERF_ENDOFSTREAM) {
      if (sample) sample->Release();
      return std::optional<Frame>(std::nullopt);
    }
    if (!sample) continue;

    const double sample_sec = static_cast<double>(ts) / 1e7;
    if (impl_->target_seek_sec >= 0.0 && sample_sec < impl_->target_seek_sec - half_frame) {
      sample->Release();
      continue;
    }
    impl_->target_seek_sec = -1.0;

    IMFMediaBuffer* buf = nullptr;
    hr = sample->ConvertToContiguousBuffer(&buf);
    sample->Release();
    if (FAILED(hr) || !buf) continue;

    BYTE* data = nullptr;
    DWORD len = 0;
    Frame frame;
    frame.index = impl_->frame_index++;
    frame.time_sec = sample_sec;
    frame.width = info_.width;
    frame.height = info_.height;
    const size_t row_bytes = static_cast<size_t>(info_.width) * 4U;
    frame.bgra.resize(row_bytes * static_cast<size_t>(info_.height));

    if (SUCCEEDED(buf->Lock(&data, nullptr, &len)) && data) {
      const int32_t stride = impl_->stride;
      if (stride >= 0) {
        const size_t src_stride = static_cast<size_t>(stride);
        for (int y = 0; y < info_.height; ++y) {
          if (static_cast<size_t>(y) * src_stride + row_bytes <= len) {
            std::memcpy(frame.bgra.data() + static_cast<size_t>(y) * row_bytes,
                        data + static_cast<size_t>(y) * src_stride, row_bytes);
          }
        }
      } else {
        // Bottom-up image when MF_MT_DEFAULT_STRIDE is negative
        const size_t abs_stride = static_cast<size_t>(-stride);
        for (int y = 0; y < info_.height; ++y) {
          const int src_y = info_.height - 1 - y;
          if (static_cast<size_t>(src_y) * abs_stride + row_bytes <= len) {
            std::memcpy(frame.bgra.data() + static_cast<size_t>(y) * row_bytes,
                        data + static_cast<size_t>(src_y) * abs_stride, row_bytes);
          }
        }
      }
      buf->Unlock();
    }
    buf->Release();
    return std::optional<Frame>(std::move(frame));
  }
#else
  return make_error("DECODE_FAILED", "MF video decoder unavailable");
#endif
}

#if !defined(__APPLE__)
std::unique_ptr<FrameSource> create_platform_frame_source() {
#if defined(_WIN32) && defined(TX_HAVE_MF)
  return std::make_unique<MfFrameSource>();
#else
  return nullptr;
#endif
}
#endif

} // namespace tx::video
