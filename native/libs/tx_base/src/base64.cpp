// spec: NATIVE_STACK §2, §10 (RFC 4648 base64)
#include "tx/base/base64.hpp"

#include <array>

namespace tx {

namespace {
constexpr char kEncodeTable[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

constexpr std::array<int8_t, 256> make_decode_table() {
  std::array<int8_t, 256> t{};
  for (auto& v : t) v = -1;
  for (int i = 0; i < 64; ++i) {
    t[static_cast<unsigned char>(kEncodeTable[i])] = static_cast<int8_t>(i);
  }
  return t;
}

constexpr auto kDecodeTable = make_decode_table();
} // namespace

std::string base64_encode(std::span<const uint8_t> data) {
  std::string out;
  out.reserve(((data.size() + 2) / 3) * 4);
  size_t i = 0;
  while (i + 3 <= data.size()) {
    const uint32_t v = (static_cast<uint32_t>(data[i]) << 16) |
                       (static_cast<uint32_t>(data[i + 1]) << 8) |
                       static_cast<uint32_t>(data[i + 2]);
    out.push_back(kEncodeTable[(v >> 18) & 0x3F]);
    out.push_back(kEncodeTable[(v >> 12) & 0x3F]);
    out.push_back(kEncodeTable[(v >> 6) & 0x3F]);
    out.push_back(kEncodeTable[v & 0x3F]);
    i += 3;
  }
  const size_t rem = data.size() - i;
  if (rem == 1) {
    const uint32_t v = static_cast<uint32_t>(data[i]) << 16;
    out.push_back(kEncodeTable[(v >> 18) & 0x3F]);
    out.push_back(kEncodeTable[(v >> 12) & 0x3F]);
    out.push_back('=');
    out.push_back('=');
  } else if (rem == 2) {
    const uint32_t v = (static_cast<uint32_t>(data[i]) << 16) |
                       (static_cast<uint32_t>(data[i + 1]) << 8);
    out.push_back(kEncodeTable[(v >> 18) & 0x3F]);
    out.push_back(kEncodeTable[(v >> 12) & 0x3F]);
    out.push_back(kEncodeTable[(v >> 6) & 0x3F]);
    out.push_back('=');
  }
  return out;
}

std::string base64_encode(std::string_view data) {
  return base64_encode(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(data.data()), data.size()));
}

Result<std::vector<uint8_t>> base64_decode(std::string_view encoded) {
  if (encoded.empty()) return std::vector<uint8_t>{};
  if (encoded.size() % 4 != 0) {
    return make_error("BAD_REQUEST", "Invalid base64 length");
  }
  std::vector<uint8_t> out;
  out.reserve((encoded.size() / 4) * 3);
  for (size_t i = 0; i < encoded.size(); i += 4) {
    const char c0 = encoded[i];
    const char c1 = encoded[i + 1];
    const char c2 = encoded[i + 2];
    const char c3 = encoded[i + 3];
    const int8_t v0 = kDecodeTable[static_cast<unsigned char>(c0)];
    const int8_t v1 = kDecodeTable[static_cast<unsigned char>(c1)];
    if (v0 < 0 || v1 < 0) return make_error("BAD_REQUEST", "Invalid base64 character");

    if (c2 == '=') {
      if (c3 != '=' || i + 4 != encoded.size()) return make_error("BAD_REQUEST", "Invalid base64 padding");
      out.push_back(static_cast<uint8_t>((v0 << 2) | (v1 >> 4)));
      break;
    }
    const int8_t v2 = kDecodeTable[static_cast<unsigned char>(c2)];
    if (v2 < 0) return make_error("BAD_REQUEST", "Invalid base64 character");
    if (c3 == '=') {
      if (i + 4 != encoded.size()) return make_error("BAD_REQUEST", "Invalid base64 padding");
      out.push_back(static_cast<uint8_t>((v0 << 2) | (v1 >> 4)));
      out.push_back(static_cast<uint8_t>(((v1 & 0x0F) << 4) | (v2 >> 2)));
      break;
    }
    const int8_t v3 = kDecodeTable[static_cast<unsigned char>(c3)];
    if (v3 < 0) return make_error("BAD_REQUEST", "Invalid base64 character");
    out.push_back(static_cast<uint8_t>((v0 << 2) | (v1 >> 4)));
    out.push_back(static_cast<uint8_t>(((v1 & 0x0F) << 4) | (v2 >> 2)));
    out.push_back(static_cast<uint8_t>(((v2 & 0x03) << 6) | v3));
  }
  return out;
}

} // namespace tx
