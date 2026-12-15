// spec: NATIVE_STACK §9.1, MCP_INTEGRATION §7.2
#pragma once

#include <string>
#include <vector>

namespace tx::helper::cli {

// Exit codes per NATIVE_STACK §9.1:
// 0 ok, 1 error, 2 usage, 3 already running, 4 daemon unreachable, 130 cancelled
int dispatch(const std::vector<std::string>& args);

} // namespace tx::helper::cli
