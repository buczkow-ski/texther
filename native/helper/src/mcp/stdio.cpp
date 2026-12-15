// spec: NATIVE_STACK §9.5, MCP_INTEGRATION §3.1, §9
#include "mcp/stdio.hpp"

#include <cstdio>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

namespace tx::helper::mcp {

void configure_binary_stdio() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
}

LineReadResult read_stdio_line(std::istream& in, size_t max_bytes) {
  LineReadResult res;
  std::string buf;
  bool too_large = false;
  bool saw_any = false;

  int ch = 0;
  while ((ch = in.get()) != std::char_traits<char>::eof()) {
    saw_any = true;
    if (ch == '\n') {
      if (!too_large && !buf.empty() && buf.back() == '\r') {
        buf.pop_back();
      }
      res.status = too_large ? LineReadStatus::TooLarge : LineReadStatus::Line;
      res.line = too_large ? std::string{} : std::move(buf);
      return res;
    }
    if (!too_large) {
      if (buf.size() >= max_bytes) {
        too_large = true;
        buf.clear();
      } else {
        buf.push_back(static_cast<char>(ch));
      }
    }
  }

  if (!saw_any) {
    res.status = LineReadStatus::Eof;
    return res;
  }
  if (too_large) {
    res.status = LineReadStatus::TooLarge;
    return res;
  }
  if (!buf.empty() && buf.back() == '\r') buf.pop_back();
  res.status = LineReadStatus::Line;
  res.line = std::move(buf);
  return res;
}

StdioWriter::StdioWriter(std::ostream& out) : out_(out) {}

void StdioWriter::write_json_line(const tx::json::Value& msg) {
  std::string line = tx::json::stringify(msg, 0);
  line.push_back('\n');
  std::lock_guard<std::mutex> lock(mutex_);
  out_.write(line.data(), static_cast<std::streamsize>(line.size()));
  out_.flush();
}

} // namespace tx::helper::mcp
