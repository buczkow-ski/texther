// spec: NATIVE_STACK §9.2, §10, ARCHITECTURE §4.2 (RFC 6455)
#pragma once

#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::net::ws {

constexpr size_t kMaxWsMessageBytes = 1024 * 1024; // 1 MiB
constexpr size_t kMaxWsOutboundQueue = 1000;

enum class Opcode : uint8_t {
  Continuation = 0x0,
  Text = 0x1,
  Binary = 0x2,
  Close = 0x8,
  Ping = 0x9,
  Pong = 0xA,
};

struct Frame {
  bool fin = true;
  Opcode opcode = Opcode::Text;
  bool masked = false;
  uint8_t mask_key[4] = {0, 0, 0, 0};
  std::vector<uint8_t> payload;
};

struct DecodeResult {
  enum class Status { Incomplete, Complete, ProtocolError };
  Status status = Status::Incomplete;
  uint16_t close_code = 1002;
  size_t bytes_consumed = 0;
  Frame frame;
};

// RFC 6455 Sec-WebSocket-Accept derivation from Sec-WebSocket-Key
std::string compute_accept_key(std::string_view client_key);

// Validates `Sec-WebSocket-Protocol: texther.v1, auth.<token>` using constant-time token comparison.
bool validate_subprotocol_auth(std::string_view header_value, std::string_view expected_token);

std::string build_handshake_response(std::string_view client_key, std::string_view selected_protocol = "texther.v1");

std::vector<uint8_t> encode_frame(Opcode opcode,
                                  std::span<const uint8_t> payload,
                                  bool fin = true,
                                  bool mask = false);
std::vector<uint8_t> encode_text(std::string_view text, bool mask = false);
std::vector<uint8_t> encode_close(uint16_t code, std::string_view reason = {}, bool mask = false);
std::vector<uint8_t> encode_pong(std::span<const uint8_t> payload, bool mask = false);
std::vector<uint8_t> encode_ping(std::span<const uint8_t> payload = {}, bool mask = false);

DecodeResult decode_frame(std::span<const uint8_t> data, bool require_masked);

// Reassembles fragmented text/binary frames up to kMaxWsMessageBytes.
class MessageAssembler {
public:
  Result<std::optional<std::string>> push(const Frame& frame);
  void reset();

private:
  bool in_progress_ = false;
  Opcode initial_opcode_ = Opcode::Text;
  std::vector<uint8_t> buffer_;
};

} // namespace tx::net::ws
