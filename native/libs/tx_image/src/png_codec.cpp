// spec: NATIVE_STACK §6.4, §7 (WIC on Windows + portable minimal PNG fallback)
#include "tx/image/png_codec.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>

#include "tx/base/fs.hpp"
#include "tx/base/strings.hpp"

#if defined(_WIN32) && defined(TX_HAVE_WIC)
#include <windows.h>
#include <wincodec.h>
#endif

namespace tx::image {

namespace {

uint32_t crc32_compute(const uint8_t* data, size_t len) {
  static uint32_t table[256];
  static bool inited = false;
  if (!inited) {
    for (uint32_t n = 0; n < 256; ++n) {
      uint32_t c = n;
      for (int k = 0; k < 8; ++k) c = (c & 1U) ? (0xEDB88320U ^ (c >> 1)) : (c >> 1);
      table[n] = c;
    }
    inited = true;
  }
  uint32_t c = 0xFFFFFFFFU;
  for (size_t i = 0; i < len; ++i) c = table[(c ^ data[i]) & 0xFFU] ^ (c >> 8);
  return c ^ 0xFFFFFFFFU;
}

uint32_t adler32_compute(const uint8_t* data, size_t len) {
  uint32_t s1 = 1;
  uint32_t s2 = 0;
  for (size_t i = 0; i < len; ++i) {
    s1 = (s1 + data[i]) % 65521U;
    s2 = (s2 + s1) % 65521U;
  }
  return (s2 << 16) | s1;
}

void push_be32(std::vector<uint8_t>& out, uint32_t v) {
  out.push_back(static_cast<uint8_t>((v >> 24) & 0xFFU));
  out.push_back(static_cast<uint8_t>((v >> 16) & 0xFFU));
  out.push_back(static_cast<uint8_t>((v >> 8) & 0xFFU));
  out.push_back(static_cast<uint8_t>(v & 0xFFU));
}

uint32_t read_be32(const uint8_t* p) {
  return (static_cast<uint32_t>(p[0]) << 24) |
         (static_cast<uint32_t>(p[1]) << 16) |
         (static_cast<uint32_t>(p[2]) << 8) |
         static_cast<uint32_t>(p[3]);
}

void push_png_chunk(std::vector<uint8_t>& out, const char type[4], const uint8_t* payload, size_t len) {
  push_be32(out, static_cast<uint32_t>(len));
  const size_t type_start = out.size();
  out.insert(out.end(), type, type + 4);
  if (len > 0) out.insert(out.end(), payload, payload + len);
  const uint32_t crc = crc32_compute(out.data() + type_start, 4 + len);
  push_be32(out, crc);
}

// Portable encoder using valid zlib stored blocks (filter=0, RGBA8). Works on every OS.
Result<std::vector<uint8_t>> encode_png_portable(const RgbaImage& img) {
  if (img.width <= 0 || img.height <= 0 ||
      img.rgba.size() != static_cast<size_t>(img.width) * static_cast<size_t>(img.height) * 4U) {
    return make_error("BAD_REQUEST", "Invalid RGBA image dimensions");
  }

  const size_t row_bytes = static_cast<size_t>(img.width) * 4U;
  std::vector<uint8_t> raw;
  raw.reserve(static_cast<size_t>(img.height) * (row_bytes + 1U));
  for (int y = 0; y < img.height; ++y) {
    raw.push_back(0); // filter type None
    const uint8_t* row = img.rgba.data() + static_cast<size_t>(y) * row_bytes;
    raw.insert(raw.end(), row, row + row_bytes);
  }

  // Wrap raw scanlines in valid zlib stored blocks (no external zlib needed)
  std::vector<uint8_t> zdata;
  zdata.push_back(0x78); // CMF: deflate, 32K window
  zdata.push_back(0x01); // FLG: valid check bits
  size_t off = 0;
  while (off < raw.size()) {
    const size_t blk = std::min<size_t>(65535U, raw.size() - off);
    const bool final_blk = (off + blk == raw.size());
    zdata.push_back(final_blk ? 0x01 : 0x00);
    const uint16_t len16 = static_cast<uint16_t>(blk);
    const uint16_t nlen16 = static_cast<uint16_t>(~len16);
    zdata.push_back(static_cast<uint8_t>(len16 & 0xFFU));
    zdata.push_back(static_cast<uint8_t>((len16 >> 8) & 0xFFU));
    zdata.push_back(static_cast<uint8_t>(nlen16 & 0xFFU));
    zdata.push_back(static_cast<uint8_t>((nlen16 >> 8) & 0xFFU));
    zdata.insert(zdata.end(), raw.begin() + static_cast<std::ptrdiff_t>(off),
                 raw.begin() + static_cast<std::ptrdiff_t>(off + blk));
    off += blk;
  }
  push_be32(zdata, adler32_compute(raw.data(), raw.size()));

  static constexpr uint8_t kSig[8] = {137, 80, 78, 71, 13, 10, 26, 10};
  std::vector<uint8_t> png(kSig, kSig + 8);
  uint8_t ihdr[13]{};
  ihdr[0] = static_cast<uint8_t>((img.width >> 24) & 0xFF);
  ihdr[1] = static_cast<uint8_t>((img.width >> 16) & 0xFF);
  ihdr[2] = static_cast<uint8_t>((img.width >> 8) & 0xFF);
  ihdr[3] = static_cast<uint8_t>(img.width & 0xFF);
  ihdr[4] = static_cast<uint8_t>((img.height >> 24) & 0xFF);
  ihdr[5] = static_cast<uint8_t>((img.height >> 16) & 0xFF);
  ihdr[6] = static_cast<uint8_t>((img.height >> 8) & 0xFF);
  ihdr[7] = static_cast<uint8_t>(img.height & 0xFF);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  push_png_chunk(png, "IHDR", ihdr, sizeof(ihdr));
  push_png_chunk(png, "IDAT", zdata.data(), zdata.size());
  push_png_chunk(png, "IEND", nullptr, 0);
  return png;
}

// Portable decoder for uncompressed stored-block RGBA8 PNGs (matches encode_png_portable for Linux/tests)
Result<RgbaImage> decode_png_portable_stored(std::span<const uint8_t> bytes) {
  static constexpr uint8_t kSig[8] = {137, 80, 78, 71, 13, 10, 26, 10};
  if (bytes.size() < 33 || std::memcmp(bytes.data(), kSig, 8) != 0) {
    return make_error("DECODE_FAILED", "Not a valid PNG signature");
  }
  int w = 0, h = 0;
  uint8_t depth = 0, color = 0;
  std::vector<uint8_t> idat;
  size_t pos = 8;
  while (pos + 12 <= bytes.size()) {
    const uint32_t len = read_be32(bytes.data() + pos);
    const char* type = reinterpret_cast<const char*>(bytes.data() + pos + 4);
    pos += 8;
    if (pos + len + 4 > bytes.size()) break;
    if (std::memcmp(type, "IHDR", 4) == 0 && len >= 13) {
      w = static_cast<int>(read_be32(bytes.data() + pos));
      h = static_cast<int>(read_be32(bytes.data() + pos + 4));
      depth = bytes[pos + 8];
      color = bytes[pos + 9];
    } else if (std::memcmp(type, "IDAT", 4) == 0) {
      idat.insert(idat.end(), bytes.data() + pos, bytes.data() + pos + len);
    } else if (std::memcmp(type, "IEND", 4) == 0) {
      break;
    }
    pos += len + 4;
  }
  if (w <= 0 || h <= 0 || depth != 8 || color != 6 || idat.size() < 6) {
    return make_error("UNSUPPORTED", "Portable PNG fallback only decodes stored 8-bit RGBA PNGs");
  }
  std::vector<uint8_t> raw;
  size_t zpos = 2; // skip zlib header
  while (zpos + 5 <= idat.size() - 4) {
    const uint8_t hdr = idat[zpos++];
    if ((hdr & 0x06U) != 0) {
      return make_error("UNSUPPORTED", "Compressed PNG requires OS WIC/ImageIO decoder");
    }
    const uint16_t len = static_cast<uint16_t>(idat[zpos] | (static_cast<uint16_t>(idat[zpos + 1]) << 8));
    zpos += 4; // len + nlen
    if (zpos + len > idat.size() - 4) return make_error("DECODE_FAILED", "Truncated stored PNG block");
    raw.insert(raw.end(), idat.data() + zpos, idat.data() + zpos + len);
    zpos += len;
    if (hdr & 0x01U) break;
  }
  const size_t row_bytes = static_cast<size_t>(w) * 4U;
  if (raw.size() != static_cast<size_t>(h) * (row_bytes + 1U)) {
    return make_error("DECODE_FAILED", "Unexpected PNG scanline size");
  }
  RgbaImage img;
  img.width = w;
  img.height = h;
  img.rgba.resize(static_cast<size_t>(h) * row_bytes);
  for (int y = 0; y < h; ++y) {
    const size_t src_off = static_cast<size_t>(y) * (row_bytes + 1U);
    if (raw[src_off] != 0) return make_error("UNSUPPORTED", "Filtered PNG requires OS decoder");
    std::memcpy(img.rgba.data() + static_cast<size_t>(y) * row_bytes, raw.data() + src_off + 1, row_bytes);
  }
  return img;
}

#if defined(_WIN32) && defined(TX_HAVE_WIC)
Result<std::vector<uint8_t>> encode_png_wic(const RgbaImage& img) {
  if (img.width <= 0 || img.height <= 0 ||
      img.rgba.size() != static_cast<size_t>(img.width) * static_cast<size_t>(img.height) * 4U) {
    return make_error("BAD_REQUEST", "Invalid RGBA image dimensions");
  }

  const HRESULT co_hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  const bool co_inited = (co_hr == S_OK || co_hr == S_FALSE);
  auto cleanup_co = [&]() {
    if (co_inited) CoUninitialize();
  };

  IWICImagingFactory* factory = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
  if (FAILED(hr) || !factory) {
    cleanup_co();
    return make_error("INTERNAL", "WIC factory creation failed");
  }

  IStream* stream = nullptr;
  hr = CreateStreamOnHGlobal(nullptr, TRUE, &stream);
  if (FAILED(hr) || !stream) {
    factory->Release();
    cleanup_co();
    return make_error("INTERNAL", "CreateStreamOnHGlobal failed");
  }

  IWICBitmapEncoder* encoder = nullptr;
  IWICBitmapFrameEncode* frame = nullptr;
  std::vector<uint8_t> out_bytes;

  do {
    hr = factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder);
    if (FAILED(hr) || !encoder) break;
    hr = encoder->Initialize(stream, WICBitmapEncoderNoCache);
    if (FAILED(hr)) break;
    hr = encoder->CreateNewFrame(&frame, nullptr);
    if (FAILED(hr) || !frame) break;
    hr = frame->Initialize(nullptr);
    if (FAILED(hr)) break;
    hr = frame->SetSize(static_cast<UINT>(img.width), static_cast<UINT>(img.height));
    if (FAILED(hr)) break;

    WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
    hr = frame->SetPixelFormat(&fmt);
    if (FAILED(hr)) break;

    const size_t n_px = static_cast<size_t>(img.width) * static_cast<size_t>(img.height);
    std::vector<uint8_t> bgra(n_px * 4U);
    for (size_t i = 0; i < n_px; ++i) {
      bgra[i * 4 + 0] = img.rgba[i * 4 + 2];
      bgra[i * 4 + 1] = img.rgba[i * 4 + 1];
      bgra[i * 4 + 2] = img.rgba[i * 4 + 0];
      bgra[i * 4 + 3] = img.rgba[i * 4 + 3];
    }

    hr = frame->WritePixels(static_cast<UINT>(img.height), static_cast<UINT>(img.width) * 4U,
                            static_cast<UINT>(bgra.size()), bgra.data());
    if (FAILED(hr)) break;
    hr = frame->Commit();
    if (FAILED(hr)) break;
    hr = encoder->Commit();
    if (FAILED(hr)) break;

    STATSTG st{};
    hr = stream->Stat(&st, STATFLAG_NONAME);
    if (FAILED(hr)) break;
    HGLOBAL hg = nullptr;
    hr = GetHGlobalFromStream(stream, &hg);
    if (FAILED(hr) || !hg) break;
    const void* ptr = GlobalLock(hg);
    if (!ptr) {
      hr = E_FAIL;
      break;
    }
    const size_t sz = static_cast<size_t>(st.cbSize.QuadPart);
    out_bytes.assign(static_cast<const uint8_t*>(ptr), static_cast<const uint8_t*>(ptr) + sz);
    GlobalUnlock(hg);
  } while (false);

  if (frame) frame->Release();
  if (encoder) encoder->Release();
  stream->Release();
  factory->Release();
  cleanup_co();

  if (FAILED(hr) || out_bytes.empty()) {
    return make_error("INTERNAL", "WIC PNG encode failed");
  }
  return out_bytes;
}

Result<RgbaImage> decode_png_wic(std::span<const uint8_t> bytes) {
  if (bytes.empty()) return make_error("DECODE_FAILED", "Empty PNG bytes");
  const HRESULT co_hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  const bool co_inited = (co_hr == S_OK || co_hr == S_FALSE);
  auto cleanup_co = [&]() {
    if (co_inited) CoUninitialize();
  };

  HGLOBAL hg = GlobalAlloc(GMEM_MOVEABLE, bytes.size());
  if (!hg) {
    cleanup_co();
    return make_error("INTERNAL", "GlobalAlloc failed");
  }
  void* dst = GlobalLock(hg);
  if (!dst) {
    GlobalFree(hg);
    cleanup_co();
    return make_error("INTERNAL", "GlobalLock failed");
  }
  std::memcpy(dst, bytes.data(), bytes.size());
  GlobalUnlock(hg);

  IStream* stream = nullptr;
  HRESULT hr = CreateStreamOnHGlobal(hg, TRUE, &stream);
  if (FAILED(hr) || !stream) {
    GlobalFree(hg);
    cleanup_co();
    return make_error("INTERNAL", "CreateStreamOnHGlobal failed");
  }

  IWICImagingFactory* factory = nullptr;
  IWICBitmapDecoder* decoder = nullptr;
  IWICBitmapFrameDecode* frame = nullptr;
  IWICFormatConverter* conv = nullptr;
  RgbaImage img;

  do {
    hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
    if (FAILED(hr) || !factory) break;
    hr = factory->CreateDecoderFromStream(stream, nullptr, WICDecodeMetadataCacheOnDemand, &decoder);
    if (FAILED(hr) || !decoder) break;
    hr = decoder->GetFrame(0, &frame);
    if (FAILED(hr) || !frame) break;
    hr = factory->CreateFormatConverter(&conv);
    if (FAILED(hr) || !conv) break;
    hr = conv->Initialize(frame, GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, nullptr, 0.0,
                          WICBitmapPaletteTypeCustom);
    if (FAILED(hr)) break;
    UINT w = 0, h = 0;
    hr = conv->GetSize(&w, &h);
    if (FAILED(hr) || w == 0 || h == 0) break;
    img.width = static_cast<int>(w);
    img.height = static_cast<int>(h);
    img.rgba.resize(static_cast<size_t>(w) * static_cast<size_t>(h) * 4U);
    hr = conv->CopyPixels(nullptr, w * 4U, static_cast<UINT>(img.rgba.size()), img.rgba.data());
  } while (false);

  if (conv) conv->Release();
  if (frame) frame->Release();
  if (decoder) decoder->Release();
  if (factory) factory->Release();
  stream->Release();
  cleanup_co();

  if (FAILED(hr) || img.rgba.empty()) {
    return make_error("DECODE_FAILED", "WIC PNG decode failed");
  }
  return img;
}
#endif

} // namespace

RgbaImage resize_rgba_max_width(const RgbaImage& img, int max_width) {
  if (max_width <= 0 || img.width <= max_width || img.width <= 0 || img.height <= 0 ||
      img.rgba.size() != static_cast<size_t>(img.width) * static_cast<size_t>(img.height) * 4U) {
    return img;
  }
  const int dst_w = max_width;
  const int dst_h = std::max(1, static_cast<int>(std::llround(
      static_cast<double>(img.height) * static_cast<double>(dst_w) / static_cast<double>(img.width))));

  RgbaImage out;
  out.width = dst_w;
  out.height = dst_h;
  out.rgba.resize(static_cast<size_t>(dst_w) * static_cast<size_t>(dst_h) * 4U);

  const double sx = static_cast<double>(img.width) / static_cast<double>(dst_w);
  const double sy = static_cast<double>(img.height) / static_cast<double>(dst_h);

  for (int y = 0; y < dst_h; ++y) {
    const double fy = (static_cast<double>(y) + 0.5) * sy - 0.5;
    const int y0 = std::clamp(static_cast<int>(std::floor(fy)), 0, img.height - 1);
    const int y1 = std::min(img.height - 1, y0 + 1);
    const double wy = std::clamp(fy - static_cast<double>(y0), 0.0, 1.0);
    for (int x = 0; x < dst_w; ++x) {
      const double fx = (static_cast<double>(x) + 0.5) * sx - 0.5;
      const int x0 = std::clamp(static_cast<int>(std::floor(fx)), 0, img.width - 1);
      const int x1 = std::min(img.width - 1, x0 + 1);
      const double wx = std::clamp(fx - static_cast<double>(x0), 0.0, 1.0);

      const uint8_t* p00 = img.rgba.data() + (static_cast<size_t>(y0) * static_cast<size_t>(img.width) + static_cast<size_t>(x0)) * 4U;
      const uint8_t* p10 = img.rgba.data() + (static_cast<size_t>(y0) * static_cast<size_t>(img.width) + static_cast<size_t>(x1)) * 4U;
      const uint8_t* p01 = img.rgba.data() + (static_cast<size_t>(y1) * static_cast<size_t>(img.width) + static_cast<size_t>(x0)) * 4U;
      const uint8_t* p11 = img.rgba.data() + (static_cast<size_t>(y1) * static_cast<size_t>(img.width) + static_cast<size_t>(x1)) * 4U;
      uint8_t* dst = out.rgba.data() + (static_cast<size_t>(y) * static_cast<size_t>(dst_w) + static_cast<size_t>(x)) * 4U;

      for (int c = 0; c < 4; ++c) {
        const double top = static_cast<double>(p00[c]) * (1.0 - wx) + static_cast<double>(p10[c]) * wx;
        const double bot = static_cast<double>(p01[c]) * (1.0 - wx) + static_cast<double>(p11[c]) * wx;
        const double val = top * (1.0 - wy) + bot * wy;
        dst[c] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(val)), 0, 255));
      }
    }
  }
  return out;
}

Result<RgbaImage> decode_image_file(const std::filesystem::path& path) {
#if defined(_WIN32) && defined(TX_HAVE_WIC)
  const HRESULT co_hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  const bool co_inited = (co_hr == S_OK || co_hr == S_FALSE);
  IWICImagingFactory* factory = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
  if (SUCCEEDED(hr) && factory) {
    IWICBitmapDecoder* decoder = nullptr;
    hr = factory->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &decoder);
    if (SUCCEEDED(hr) && decoder) {
      IWICBitmapFrameDecode* frame = nullptr;
      hr = decoder->GetFrame(0, &frame);
      if (SUCCEEDED(hr) && frame) {
        IWICFormatConverter* conv = nullptr;
        hr = factory->CreateFormatConverter(&conv);
        if (SUCCEEDED(hr) && conv) {
          hr = conv->Initialize(frame, GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom);
          if (SUCCEEDED(hr)) {
            UINT w = 0, h = 0;
            conv->GetSize(&w, &h);
            RgbaImage img;
            img.width = static_cast<int>(w);
            img.height = static_cast<int>(h);
            img.rgba.resize(static_cast<size_t>(w) * static_cast<size_t>(h) * 4U);
            hr = conv->CopyPixels(nullptr, w * 4U, static_cast<UINT>(img.rgba.size()), img.rgba.data());
            conv->Release();
            frame->Release();
            decoder->Release();
            factory->Release();
            if (co_inited) CoUninitialize();
            if (SUCCEEDED(hr)) return img;
            return make_error("DECODE_FAILED", "WIC CopyPixels failed");
          }
          conv->Release();
        }
        frame->Release();
      }
      decoder->Release();
    }
    factory->Release();
  }
  if (co_inited) CoUninitialize();
#endif
  auto bytes = tx::fs::read_bytes(path);
  if (!bytes) return bytes.error();
  return decode_png_bytes(bytes.value());
}

Result<RgbaImage> decode_png_bytes(std::span<const uint8_t> bytes) {
#if defined(_WIN32) && defined(TX_HAVE_WIC)
  if (auto r = decode_png_wic(bytes)) return r;
#endif
  return decode_png_portable_stored(bytes);
}

Result<std::vector<uint8_t>> encode_png_bytes(const RgbaImage& img) {
#if defined(_WIN32) && defined(TX_HAVE_WIC)
  if (auto r = encode_png_wic(img)) return r;
#endif
  return encode_png_portable(img);
}

Result<void> write_png_file(const std::filesystem::path& path, const RgbaImage& img) {
  auto bytes = encode_png_bytes(img);
  if (!bytes) return bytes.error();
  return tx::fs::write_atomic(path, bytes.value(), false);
}

} // namespace tx::image
