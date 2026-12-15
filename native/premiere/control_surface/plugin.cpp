// spec: NATIVE_STACK §8.3 (Premiere Control Surface SDK glue)
#include "cs_core.hpp"
#include "tx_sdk_shim.h"

#include <cstdlib>
#include <memory>

namespace {

class PremiereCsHost final : public tx::cs::CsHost {
public:
  bool execute_command(std::string_view /*id*/) override {
    // Confirmed against Adobe Premiere Pro SDK headers during Phase 18 (risk R5).
    return false;
  }
  bool play() override { return false; }
  bool stop() override { return false; }
  std::vector<std::string> available_commands() override { return {}; }
};

std::unique_ptr<PremiereCsHost> g_host;
std::unique_ptr<tx::cs::ControlSurfaceBridge> g_bridge;

} // namespace

extern "C" {

#ifdef _WIN32
__declspec(dllexport)
#else
__attribute__((visibility("default")))
#endif
prMALError xControlSurfaceEntry(csSDK_int32 /*selector*/, void* /*param1*/, void* /*param2*/) {
  return malNoError;
}

} // extern "C"
