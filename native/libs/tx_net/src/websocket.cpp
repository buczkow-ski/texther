// spec: NATIVE_STACK §9.2, §10, ARCHITECTURE §4.2 (RFC 6455)
#include "tx/net/websocket.hpp"

#include <cstring>

#include "tx/base/base64.hpp"
#include "tx/base/crypto.hpp"
#include "tx/base/strings.hpp"

namespace tx::net::ws {

namespace {
constexpr std::string_view kWsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
} // namespace

std::string compute_accept_key(std::string_view client_key) {
  std::string combined;
  combined.reserve(client_key.size() + kWsGuid.size());
  combined.append(client_key);
  combined.append(kWsGuid);
  const auto digest = tx::crypto::sha1(combined);
  return tx::base64_encode(digest);
}

bool validate_subprotocol_auth(std::string_view header_value, std::string_view expected_token) {
  bool has_proto = false;
  bool has_valid_auth = false;
  for (const auto& raw_tok : split(header_value, ',')) {
    const std::string tok = trim_ascii(raw_tok);
    if (tok == "texther.v1") {
      has_proto = true;
    } else if (starts_with(tok, "auth.")) {
      const std::string_view supplied = std::string_view(tok).substr(5);
      if (tx::crypto::constant_time_equal(supplied, expected_token)) {
        has_valid_auth = true;
      }
    }
  }
  return has_proto && has_valid_auth;
}

std::string build_handshake_response(std::string_view client_key, std::string_view selected_protocol) {
  std::string out;
  out += "HTTP/1.1 101 Switching Protocols\r\n";
  out += "Upgrade: websocket\r\n";
  out += "Connection: Upgrade\r\n";
  out += "Sec-WebSocket-Accept: " + compute_accept_key(client_key) + "\r\n";
  if (!selected_protocol.empty()) {
    out += "Sec-WebSocket-Protocol: ";
    out += selected_protocol;
    out += "\r\n";
  }
  out += "\r\n";
  return out;
}

std::vector<uint8_t> encode_frame(Opcode opcode,
                                  std::span<const uint8_t> payload,
                                  bool fin,
                                  bool mask) {
  std::vector<uint8_t> out;
  out.reserve(14 + payload.size());
  const uint8_t b0 = static_cast<uint8_t>((fin ? 0x80U : 0x00U) | (static_cast<uint8_t>(opcode) & 0x0FU));
  out.push_back(b0);

  const uint8_t mask_bit = mask ? 0x80U : 0x00U;
  if (payload.size() < 126) {
    out.push_back(static_cast<uint8_t>(mask_bit | payload.size()));
  } else if (payload.size() <= 0xFFFFU) {
    out.push_back(static_cast<uint8_t>(mask_bit | 126U));
    out.push_back(static_cast<uint8_t>((payload.size() >> 8) & 0xFFU));
    out.push_back(static_cast<uint8_t>(payload.size() & 0xFFU));
  } else {
    out.push_back(static_cast<uint8_t>(mask_bit | 127U));
    const uint64_t len = static_cast<uint64_t>(payload.size());
    for (int i = 7; i >= 0; --i) {
      out.push_back(static_cast<uint8_t>((len >> (i * 8)) & 0xFFU));
    }
  }

  uint8_t key[4] = {0, 0, 0, 0};
  if (mask) {
    auto rnd = tx::crypto::random_bytes(4);
    if (rnd && rnd.value().size() == 4) {
      std::memcpy(key, rnd.value().data(), 4);
    } else {
      key[0] = 0x37; key[1] = 0xFA; key[2] = 0x21; key[3] = 0x3D;
    }
    out.insert(out.end(), key, key + 4);
    for (size_t i = 0; i < payload.size(); ++i) {
      out.push_back(static_cast<uint8_t>(payload[i] ^ key[i % 4]));
    }
  } else {
    out.insert(out.end(), payload.begin(), payload.end());
  }
  return out;
}

std::vector<uint8_t> encode_text(std::string_view text, bool mask) {
  return encode_frame(Opcode::Text,
                      std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(text.data()), text.size()),
                      true, mask);
}

std::vector<uint8_t> encode_close(uint16_t code, std::string_view reason, bool mask) {
  std::vector<uint8_t> payload;
  payload.reserve(2 + reason.size());
  payload.push_back(static_cast<uint8_t>((code >> 8) & 0xFFU));
  payload.push_back(static_cast<uint8_t>(code & 0xFFU));
  payload.insert(payload.end(), reason.begin(), reason.end());
  return encode_frame(Opcode::Close, payload, true, mask);
}

std::vector<uint8_t> encode_pong(std::span<const uint8_t> payload, bool mask) {
  return encode_frame(Opcode::Pong, payload, true, mask);
}

std::vector<uint8_t> encode_ping(std::span<const uint8_t> payload, bool mask) {
  return encode_frame(Opcode::Ping, payload, true, mask);
}

DecodeResult decode_frame(std::span<const uint8_t> data, bool require_masked) {
  DecodeResult res;
  if (data.size() < 2) {
    res.status = DecodeResult::Status::Incomplete;
    return res;
  }

  const uint8_t b0 = data[0];
  const uint8_t b1 = data[1];
  if ((b0 & 0x70U) != 0) {
    res.status = DecodeResult::Status::ProtocolError;
    res.close_code = 1002;
    return res;
  }

  const bool fin = (b0 & 0x80U) != 0;
  const uint8_t raw_op = b0 & 0x0FU;
  const bool masked = (b1 & 0x80U) != 0;
  if (require_masked && !masked) {
    res.status = DecodeResult::Status::ProtocolError;
    res.close_code = 1002;
    return res;
  }

  const bool is_control = (raw_op & 0x08U) != 0;
  if (is_control && !fin) {
    res.status = DecodeResult::Status::ProtocolError;
    res.close_code = 1002;
    return res;
  }

  uint64_t len = b1 & 0x7FU;
  size_t pos = 2;
  if (len == 126) {
    if (data.size() < pos + 2) return res;
    len = (static_cast<uint64_t>(data[pos]) << 8) | data[pos + 1];
    pos += 2;
  } else if (len == 127) {
    if (data.size() < pos + 8) return res;
    len = 0;
    for (int i = 0; i < 8; ++i) {
      len = (len << 8) | data[pos + static_cast<size_t>(i)];
    }
    pos += 8;
  }

  if (is_control && len > 125) {
    res.status = DecodeResult::Status::ProtocolError;
    res.close_code = 1002;
    return res;
  }
  if (len > kMaxWsMessageBytes) {
    res.status = DecodeResult::Status::ProtocolError;
    res.close_code = 1009;
    return res;
  }

  const size_t mask_bytes = masked ? 4 : 0;
  if (data.size() < pos + mask_bytes + len) {
    res.status = DecodeResult::Status::Incomplete;
    return res;
  }

  res.frame.fin = fin;
  res.frame.opcode = static_cast<Opcode>(raw_op);
  res.frame.masked = masked;
  if (masked) {
    std::memcpy(res.frame.mask_key, data.data() + pos, 4);
    pos += 4;
  }
  res.frame.payload.resize(static_cast<size_t>(len));
  for (size_t i = 0; i < static_cast<size_t>(len); ++i) {
    const uint8_t byte = data[pos + i];
    res.frame.payload[i] = masked ? static_cast<uint8_t>(byte ^ res.frame.mask_key[i % 4]) : byte;
  }
  res.bytes_consumed = pos + static_cast<size_t>(len);
  res.status = DecodeResult::Status::Complete;
  return res;
}

Result<std::optional<std::string>> MessageAssembler::push(const Frame& frame) {
  if (frame.opcode == Opcode::Continuation) {
    if (!in_progress_) {
      return make_error("BAD_REQUEST", "Unexpected WebSocket continuation frame");
    }
    if (buffer_.size() + frame.payload.size() > kMaxWsMessageBytes) {
      reset();
      return make_error("BAD_REQUEST", "WebSocket message exceeds 1 MiB limit");
    }
    buffer_.insert(buffer_.end(), frame.payload.begin(), frame.payload.end());
    if (frame.fin) {
      std::string msg(reinterpret_cast<const char*>(buffer_.data()), buffer_.size());
      reset();
      return std::optional<std::string>(std::move(msg));
    }
    return std::optional<std::string>(std::nullopt);
  }

  if (frame.opcode == Opcode::Text || frame.opcode == Opcode::Binary) {
    if (in_progress_) {
      reset();
      return make_error("BAD_REQUEST", "New WebSocket data frame while fragmented message in progress");
    }
    if (frame.fin) {
      return std::optional<std::string>(
          std::string(reinterpret_cast<const char*>(frame.payload.data()), frame.payload.size()));
    }
    in_progress_ = true;
    initial_opcode_ = frame.opcode;
    buffer_ = frame.payload;
    return std::optional<std::string>(std::nullopt);
  }

  return std::optional<std::string>(std::nullopt);
}

void MessageAssembler::reset() {
  in_progress_ = false;
  buffer_.clear();
}

} // namespace tx::net::ws
