#include "tx/platform/clipboard.hpp"

#include <cstdlib>
#include <cstring>
#include <iostream>
#include <vector>

namespace {

int g_failures = 0;

void expect(bool cond, const char* expr, int line) {
  if (!cond) {
    std::cerr << "FAIL line " << line << ": " << expr << "\n";
    ++g_failures;
  }
}

#define EXPECT(x) expect(static_cast<bool>(x), #x, __LINE__)

void write_le16(std::vector<uint8_t>& buf, size_t off, uint16_t v) {
  buf[off + 0] = static_cast<uint8_t>(v & 0xFFU);
  buf[off + 1] = static_cast<uint8_t>((v >> 8) & 0xFFU);
}

void write_le32(std::vector<uint8_t>& buf, size_t off, uint32_t v) {
  buf[off + 0] = static_cast<uint8_t>(v & 0xFFU);
  buf[off + 1] = static_cast<uint8_t>((v >> 8) & 0xFFU);
  buf[off + 2] = static_cast<uint8_t>((v >> 16) & 0xFFU);
  buf[off + 3] = static_cast<uint8_t>((v >> 24) & 0xFFU);
}

void write_le32s(std::vector<uint8_t>& buf, size_t off, int32_t v) {
  uint32_t u = 0;
  std::memcpy(&u, &v, sizeof(u));
  write_le32(buf, off, u);
}

void test_dib_v5_bitfields_offset_and_xrgb_alpha() {
  // BITMAPV5HEADER (124 bytes) with BI_BITFIELDS (3): masks are ALREADY inside the 124-byte header.
  // Pixel data starts at byte 124 (NOT 136!). All pixels have XRGB alpha = 0 -> must become 255!
  constexpr int w = 2;
  constexpr int h = 1;
  std::vector<uint8_t> dib(124 + w * h * 4, 0);
  write_le32(dib, 0, 124);         // bV5Size
  write_le32s(dib, 4, w);          // bV5Width
  write_le32s(dib, 8, -h);         // top-down
  write_le16(dib, 12, 1);          // planes
  write_le16(dib, 14, 32);         // bitCount
  write_le32(dib, 16, 3);          // BI_BITFIELDS
  write_le32(dib, 40, 0x00FF0000); // RedMask
  write_le32(dib, 44, 0x0000FF00); // GreenMask
  write_le32(dib, 48, 0x000000FF); // BlueMask
  write_le32(dib, 52, 0xFF000000); // AlphaMask set, yet all pixels have 0x00 (XRGB)

  // Pixel 0 (BGRA): B=10, G=20, R=30, A=0
  dib[124 + 0] = 10;
  dib[124 + 1] = 20;
  dib[124 + 2] = 30;
  dib[124 + 3] = 0;
  // Pixel 1 (BGRA): B=40, G=50, R=60, A=0
  dib[124 + 4] = 40;
  dib[124 + 5] = 50;
  dib[124 + 6] = 60;
  dib[124 + 7] = 0;

  auto res = tx::platform::decode_dib_to_rgba(dib);
  EXPECT(static_cast<bool>(res));
  if (res) {
    const auto& img = res.value();
    EXPECT(img.width == 2 && img.height == 1);
    EXPECT(img.rgba[0] == 30 && img.rgba[1] == 20 && img.rgba[2] == 10 && img.rgba[3] == 255);
    EXPECT(img.rgba[4] == 60 && img.rgba[5] == 50 && img.rgba[6] == 40 && img.rgba[7] == 255);
  }
}

void test_dib_v5_preserves_real_alpha() {
  // BITMAPV5HEADER with bV5AlphaMask != 0 AND at least one non-zero alpha pixel preserves per-pixel alpha.
  std::vector<uint8_t> dib(124 + 2 * 4, 0);
  write_le32(dib, 0, 124);
  write_le32s(dib, 4, 2);
  write_le32s(dib, 8, -1);
  write_le16(dib, 12, 1);
  write_le16(dib, 14, 32);
  write_le32(dib, 16, 3);
  write_le32(dib, 52, 0xFF000000);

  dib[124 + 0] = 1; dib[124 + 1] = 2; dib[124 + 2] = 3; dib[124 + 3] = 128;
  dib[124 + 4] = 4; dib[124 + 5] = 5; dib[124 + 6] = 6; dib[124 + 7] = 0;

  auto res = tx::platform::decode_dib_to_rgba(dib);
  EXPECT(static_cast<bool>(res));
  if (res) {
    const auto& img = res.value();
    EXPECT(img.rgba[3] == 128);
    EXPECT(img.rgba[7] == 0);
  }
}

void test_dib_v1_bitfields_adds_12_byte_mask_offset() {
  // Classic 40-byte BITMAPINFOHEADER + BI_BITFIELDS adds 12 bytes of channel masks before pixels (offset 52).
  std::vector<uint8_t> dib(40 + 12 + 4, 0);
  write_le32(dib, 0, 40);
  write_le32s(dib, 4, 1);
  write_le32s(dib, 8, 1); // bottom-up
  write_le16(dib, 12, 1);
  write_le16(dib, 14, 32);
  write_le32(dib, 16, 3); // BI_BITFIELDS
  write_le32(dib, 40, 0x00FF0000);
  write_le32(dib, 44, 0x0000FF00);
  write_le32(dib, 48, 0x000000FF);

  dib[52 + 0] = 77;  // B
  dib[52 + 1] = 88;  // G
  dib[52 + 2] = 99;  // R
  dib[52 + 3] = 12;  // ignored for BITMAPINFOHEADER -> forced 255

  auto res = tx::platform::decode_dib_to_rgba(dib);
  EXPECT(static_cast<bool>(res));
  if (res) {
    const auto& img = res.value();
    EXPECT(img.rgba[0] == 99 && img.rgba[1] == 88 && img.rgba[2] == 77 && img.rgba[3] == 255);
  }
}

void test_dib_truncated_buffer_rejected() {
  // Claims 4x4 32bpp (64 pixel bytes) after 40-byte header, but only provides 60 bytes total -> must fail cleanly.
  std::vector<uint8_t> dib(60, 0);
  write_le32(dib, 0, 40);
  write_le32s(dib, 4, 4);
  write_le32s(dib, 8, 4);
  write_le16(dib, 12, 1);
  write_le16(dib, 14, 32);
  write_le32(dib, 16, 0);

  auto res = tx::platform::decode_dib_to_rgba(dib);
  EXPECT(!static_cast<bool>(res));
}

void test_dib_24bpp_row_padding() {
  // Width 3, height 1, 24bpp: row data = 9 bytes, padded stride = 12 bytes.
  std::vector<uint8_t> dib(40 + 12, 0);
  write_le32(dib, 0, 40);
  write_le32s(dib, 4, 3);
  write_le32s(dib, 8, 1);
  write_le16(dib, 12, 1);
  write_le16(dib, 14, 24);
  write_le32(dib, 16, 0);

  dib[40 + 0] = 11; dib[40 + 1] = 22; dib[40 + 2] = 33;
  dib[40 + 3] = 44; dib[40 + 4] = 55; dib[40 + 5] = 66;
  dib[40 + 6] = 77; dib[40 + 7] = 88; dib[40 + 8] = 99;

  auto res = tx::platform::decode_dib_to_rgba(dib);
  EXPECT(static_cast<bool>(res));
  if (res) {
    const auto& img = res.value();
    EXPECT(img.rgba[0] == 33 && img.rgba[1] == 22 && img.rgba[2] == 11 && img.rgba[3] == 255);
    EXPECT(img.rgba[8] == 99 && img.rgba[9] == 88 && img.rgba[10] == 77 && img.rgba[11] == 255);
  }
}

} // namespace

int main() {
  test_dib_v5_bitfields_offset_and_xrgb_alpha();
  test_dib_v5_preserves_real_alpha();
  test_dib_v1_bitfields_adds_12_byte_mask_offset();
  test_dib_truncated_buffer_rejected();
  test_dib_24bpp_row_padding();
  if (g_failures > 0) {
    std::cerr << g_failures << " assertion(s) failed\n";
    return EXIT_FAILURE;
  }
  std::cout << "test_clipboard_dib: PASS\n";
  return EXIT_SUCCESS;
}
