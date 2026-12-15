// spec: NATIVE_STACK §7, ARCHITECTURE §4.4 (Windows clipboard PNG / CF_DIBV5)
#include "tx/platform/clipboard.hpp"

#include <cstring>

#include "tx/base/fs.hpp"
#include "tx/base/strings.hpp"
#include "tx/image/png_codec.hpp"

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx::platform {

namespace {

uint16_t read_le16(const uint8_t* p) {
  return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8);
}

uint32_t read_le32(const uint8_t* p) {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) |
         (static_cast<uint32_t>(p[3]) << 24);
}

int32_t read_le32s(const uint8_t* p) {
  const uint32_t u = read_le32(p);
  int32_t s = 0;
  std::memcpy(&s, &u, sizeof(s));
  return s;
}

std::filesystem::path unique_png_path(const std::filesystem::path& dir, const std::string& basename) {
  std::string stem = basename.empty() ? "paste" : basename;
  if (tx::ends_with(tx::to_lower_ascii(stem), ".png")) stem.resize(stem.size() - 4);
  std::error_code ec;
  auto p = dir / tx::path_from_utf8(stem + ".png");
  if (!std::filesystem::exists(p, ec)) return p;
  for (int n = 2; n < 10000; ++n) {
    p = dir / tx::path_from_utf8(stem + "-" + std::to_string(n) + ".png");
    if (!std::filesystem::exists(p, ec)) return p;
  }
  return p;
}
} // namespace

Result<tx::image::RgbaImage> decode_dib_to_rgba(std::span<const uint8_t> dib_bytes) {
  constexpr uint32_t kBiRgb = 0;
  constexpr uint32_t kBiBitfields = 3;
  constexpr uint32_t kBitmapInfoHeaderSize = 40;
  constexpr uint32_t kBitmapV4HeaderSize = 108;

  if (dib_bytes.size() < kBitmapInfoHeaderSize) {
    return make_error("DECODE_FAILED", "Truncated DIB header");
  }

  const uint8_t* base = dib_bytes.data();
  const uint32_t bi_size = read_le32(base + 0);
  const int32_t bi_width = read_le32s(base + 4);
  const int32_t bi_height = read_le32s(base + 8);
  const uint16_t bi_bit_count = read_le16(base + 14);
  const uint32_t bi_compression = read_le32(base + 16);
  const uint32_t bi_clr_used = read_le32(base + 32);

  if (bi_size < kBitmapInfoHeaderSize || bi_size > dib_bytes.size()) {
    return make_error("DECODE_FAILED", "Invalid DIB header size");
  }
  if (bi_width <= 0 || bi_height == 0 || (bi_bit_count != 32 && bi_bit_count != 24)) {
    return make_error("UNSUPPORTED", "Unsupported DIB dimensions or bit depth");
  }
  if (bi_compression != kBiRgb && bi_compression != kBiBitfields) {
    return make_error("UNSUPPORTED", "Unsupported DIB compression");
  }

  const int64_t w64 = bi_width;
  const int64_t h64 = (bi_height < 0) ? -static_cast<int64_t>(bi_height) : static_cast<int64_t>(bi_height);
  if (w64 > 32768 || h64 > 32768) {
    return make_error("BAD_REQUEST", "DIB dimensions exceed safety limit");
  }
  const int w = static_cast<int>(w64);
  const int hgt = static_cast<int>(h64);
  const bool bottom_up = bi_height > 0;

  // BI_BITFIELDS appends 3 DWORD masks (12 bytes) ONLY after a 40-byte BITMAPINFOHEADER.
  // BITMAPV4HEADER (108) and BITMAPV5HEADER (124) already embed the masks inside biSize.
  uint64_t header_bytes = bi_size;
  if (bi_size == kBitmapInfoHeaderSize && bi_compression == kBiBitfields) {
    header_bytes += 12ULL;
  }
  if (bi_clr_used > 0) {
    header_bytes += static_cast<uint64_t>(bi_clr_used) * 4ULL;
  }

  const uint64_t stride = ((static_cast<uint64_t>(w) * static_cast<uint64_t>(bi_bit_count) + 31ULL) / 32ULL) * 4ULL;
  const uint64_t pixel_bytes = stride * static_cast<uint64_t>(hgt);
  if (header_bytes > dib_bytes.size() || pixel_bytes > dib_bytes.size() - header_bytes) {
    return make_error("DECODE_FAILED", "DIB pixel buffer truncated");
  }

  const uint8_t* pixels = base + static_cast<size_t>(header_bytes);

  // Only honor 32bpp alpha when V4/V5 header declares a non-zero alpha mask AND at least one
  // pixel has non-zero alpha (PrintScreen/Snipping Tool/GDI often emit 0x00 in the XRGB byte).
  bool use_pixel_alpha = false;
  if (bi_bit_count == 32 && bi_size >= kBitmapV4HeaderSize) {
    const uint32_t alpha_mask = read_le32(base + 52);
    if (alpha_mask != 0) {
      for (int y = 0; y < hgt && !use_pixel_alpha; ++y) {
        const uint8_t* row = pixels + static_cast<size_t>(y) * static_cast<size_t>(stride);
        for (int x = 0; x < w; ++x) {
          if (row[static_cast<size_t>(x) * 4U + 3] != 0) {
            use_pixel_alpha = true;
            break;
          }
        }
      }
    }
  }

  tx::image::RgbaImage img;
  img.width = w;
  img.height = hgt;
  img.rgba.resize(static_cast<size_t>(w) * static_cast<size_t>(hgt) * 4U);
  const size_t bpp = static_cast<size_t>(bi_bit_count / 8);

  for (int y = 0; y < hgt; ++y) {
    const int sy = bottom_up ? (hgt - 1 - y) : y;
    const uint8_t* row = pixels + static_cast<size_t>(sy) * static_cast<size_t>(stride);
    for (int x = 0; x < w; ++x) {
      const size_t dst_i = (static_cast<size_t>(y) * static_cast<size_t>(w) + static_cast<size_t>(x)) * 4U;
      img.rgba[dst_i + 0] = row[static_cast<size_t>(x) * bpp + 2];
      img.rgba[dst_i + 1] = row[static_cast<size_t>(x) * bpp + 1];
      img.rgba[dst_i + 2] = row[static_cast<size_t>(x) * bpp + 0];
      img.rgba[dst_i + 3] = use_pixel_alpha ? row[static_cast<size_t>(x) * bpp + 3] : 255;
    }
  }
  return img;
}

ClipboardState query_clipboard_state() {
  ClipboardState st;
#ifdef _WIN32
  const UINT png_fmt = RegisterClipboardFormatW(L"PNG");
  if (!OpenClipboard(nullptr)) return st;
  if (IsClipboardFormatAvailable(png_fmt)) {
    st.has_image = true;
    st.formats.push_back("PNG");
  }
  if (IsClipboardFormatAvailable(CF_DIBV5)) {
    st.has_image = true;
    st.formats.push_back("CF_DIBV5");
    if (HANDLE h = GetClipboardData(CF_DIBV5)) {
      const size_t sz = GlobalSize(h);
      if (sz >= sizeof(BITMAPINFOHEADER)) {
        if (const auto* hdr = static_cast<const BITMAPINFOHEADER*>(GlobalLock(h))) {
          st.width = static_cast<int>(hdr->biWidth);
          st.height = static_cast<int>(hdr->biHeight < 0 ? -hdr->biHeight : hdr->biHeight);
          GlobalUnlock(h);
        }
      }
    }
  } else if (IsClipboardFormatAvailable(CF_DIB)) {
    st.has_image = true;
    st.formats.push_back("CF_DIB");
    if (HANDLE h = GetClipboardData(CF_DIB)) {
      const size_t sz = GlobalSize(h);
      if (sz >= sizeof(BITMAPINFOHEADER)) {
        if (const auto* hdr = static_cast<const BITMAPINFOHEADER*>(GlobalLock(h))) {
          st.width = static_cast<int>(hdr->biWidth);
          st.height = static_cast<int>(hdr->biHeight < 0 ? -hdr->biHeight : hdr->biHeight);
          GlobalUnlock(h);
        }
      }
    }
  }
  CloseClipboard();
#endif
  return st;
}

Result<SavedClipboardImage> save_clipboard_image(const std::filesystem::path& dir,
                                                 const std::string& basename) {
#ifdef _WIN32
  auto mk = tx::fs::ensure_dir(dir);
  if (!mk) return mk.error();
  const UINT png_fmt = RegisterClipboardFormatW(L"PNG");
  if (!OpenClipboard(nullptr)) return make_error("INTERNAL", "OpenClipboard failed");

  if (IsClipboardFormatAvailable(png_fmt)) {
    HANDLE h = GetClipboardData(png_fmt);
    if (h) {
      const size_t sz = GlobalSize(h);
      const void* ptr = GlobalLock(h);
      if (ptr && sz > 0) {
        std::vector<uint8_t> bytes(static_cast<const uint8_t*>(ptr), static_cast<const uint8_t*>(ptr) + sz);
        GlobalUnlock(h);
        CloseClipboard();
        const auto dst = unique_png_path(dir, basename);
        auto w = tx::fs::write_atomic(dst, bytes, false);
        if (!w) return w.error();
        int width = 0, height = 0;
        if (auto dec = tx::image::decode_image_file(dst)) {
          width = dec.value().width;
          height = dec.value().height;
        }
        return SavedClipboardImage{dst, width, height};
      }
      if (ptr) GlobalUnlock(h);
    }
  }

  if (IsClipboardFormatAvailable(CF_DIBV5) || IsClipboardFormatAvailable(CF_DIB)) {
    const UINT fmt = IsClipboardFormatAvailable(CF_DIBV5) ? CF_DIBV5 : CF_DIB;
    HANDLE h = GetClipboardData(fmt);
    if (h) {
      const size_t sz = GlobalSize(h);
      const auto* ptr = static_cast<const uint8_t*>(GlobalLock(h));
      if (ptr && sz > 0) {
        auto img_res = decode_dib_to_rgba(std::span<const uint8_t>(ptr, sz));
        GlobalUnlock(h);
        CloseClipboard();
        if (!img_res) return img_res.error();
        const auto dst = unique_png_path(dir, basename);
        auto wr = tx::image::write_png_file(dst, img_res.value());
        if (!wr) return wr.error();
        return SavedClipboardImage{dst, img_res.value().width, img_res.value().height};
      }
      if (ptr) GlobalUnlock(h);
    }
  }

  CloseClipboard();
  return make_error("NOT_FOUND", "No image on clipboard");
#else
  (void)dir;
  (void)basename;
  return make_error("NOT_FOUND", "Clipboard unavailable");
#endif
}

} // namespace tx::platform
