// spec: NATIVE_STACK §9.4
#pragma once

#include <cstdint>
#include <string>

namespace tx {

std::string now_iso8601_utc();
std::string today_yyyymmdd_utc();
int64_t monotonic_ms();
int64_t monotonic_us();
int64_t unix_epoch_ms();

} // namespace tx
