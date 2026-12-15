// spec: NATIVE_STACK §2, §9.3
#include "tx/base/uuid.hpp"

#include <cstdio>

#include "tx/base/crypto.hpp"

namespace tx {

std::string generate_uuid_v4() {
  auto rnd = crypto::random_bytes(16);
  std::vector<uint8_t> b = rnd ? rnd.value() : std::vector<uint8_t>(16, 0);
  b[6] = static_cast<uint8_t>((b[6] & 0x0FU) | 0x40U);
  b[8] = static_cast<uint8_t>((b[8] & 0x3FU) | 0x80U);
  char buf[40];
  std::snprintf(buf, sizeof(buf),
                "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
                b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
                b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
  return std::string(buf);
}

std::string generate_job_id() {
  auto hex = crypto::random_hex(6);
  return "j_" + (hex ? hex.value() : std::string("000000000000"));
}

} // namespace tx
