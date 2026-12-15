// spec: NATIVE_STACK §2, §4.5, §7, §10, ARCHITECTURE §4.2
#pragma once

#include <array>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::crypto {

class Sha1 {
public:
  Sha1();
  void update(std::span<const uint8_t> data);
  void update(std::string_view data);
  std::array<uint8_t, 20> finalize();

private:
  void process_block(const uint8_t block[64]);
  uint32_t state_[5];
  uint64_t total_bytes_ = 0;
  uint8_t buf_[64];
  size_t buf_len_ = 0;
};

class Sha256 {
public:
  Sha256();
  void update(std::span<const uint8_t> data);
  void update(std::string_view data);
  std::array<uint8_t, 32> finalize();

private:
  void process_block(const uint8_t block[64]);
  uint32_t state_[8];
  uint64_t total_bytes_ = 0;
  uint8_t buf_[64];
  size_t buf_len_ = 0;
};

std::array<uint8_t, 20> sha1(std::span<const uint8_t> data);
std::array<uint8_t, 20> sha1(std::string_view data);
std::string sha1_hex(std::span<const uint8_t> data);
std::string sha1_hex(std::string_view data);

std::array<uint8_t, 32> sha256(std::span<const uint8_t> data);
std::array<uint8_t, 32> sha256(std::string_view data);
std::string sha256_hex(std::span<const uint8_t> data);
std::string sha256_hex(std::string_view data);

std::string to_hex(std::span<const uint8_t> bytes);

Result<std::vector<uint8_t>> random_bytes(size_t count);
Result<std::string> random_hex(size_t byte_count);

bool constant_time_equal(std::string_view a, std::string_view b) noexcept;

} // namespace tx::crypto
