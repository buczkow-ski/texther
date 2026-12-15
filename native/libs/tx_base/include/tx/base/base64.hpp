// spec: NATIVE_STACK §2, §10
#pragma once

#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx {

std::string base64_encode(std::span<const uint8_t> data);
std::string base64_encode(std::string_view data);
Result<std::vector<uint8_t>> base64_decode(std::string_view encoded);

} // namespace tx
