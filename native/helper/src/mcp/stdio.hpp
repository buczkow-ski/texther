// spec: NATIVE_STACK §9.5, MCP_INTEGRATION §3.1, §9 (Binary stdio framing with 10 MB frame limit)
#pragma once

#include <cstddef>
#include <istream>
#include <mutex>
#include <ostream>
#include <string>
#include <string_view>

#include "tx/base/json.hpp"

namespace tx::helper::mcp {

constexpr size_t kMaxStdioLineBytes = 10 * 1024 * 1024; // 10 MiB max frame limit (MCP_INTEGRATION §9)

enum class LineReadStatus {
  Line,
  TooLarge,
  Eof,
};

struct LineReadResult {
  LineReadStatus status = LineReadStatus::Eof;
  std::string line;
};

// Configures stdin/stdout to binary mode on Windows so CRLF/LF framing is exact.
void configure_binary_stdio();

// Reads a single newline-delimited UTF-8 frame (strips optional trailing \r).
// If the line exceeds max_bytes, discards the remainder of the line and returns TooLarge.
LineReadResult read_stdio_line(std::istream& in, size_t max_bytes = kMaxStdioLineBytes);

class StdioWriter {
public:
  explicit StdioWriter(std::ostream& out);
  void write_json_line(const tx::json::Value& msg);

private:
  std::ostream& out_;
  std::mutex mutex_;
};

} // namespace tx::helper::mcp
