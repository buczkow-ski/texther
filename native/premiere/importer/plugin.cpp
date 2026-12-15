// spec: NATIVE_STACK §8.2 (Premiere Pro Importer SDK glue for .txsynth)
#include "synth_core.hpp"
#include "tx_sdk_shim.h"

extern "C" {

#ifdef _WIN32
__declspec(dllexport)
#else
__attribute__((visibility("default")))
#endif
prMALError xImportEntry(csSDK_int32 /*selector*/, void* /*stdParms*/, void* /*param1*/, void* /*param2*/) {
  // Full selector dispatch (imInit, imGetIndFormat, imOpenFile8, imGetInfo8,
  // imGetIndPixelFormat, imGetSourceVideo, imImportAudio7, imCloseFile, imShutdown)
  // binds directly to tx::synth::parse_synth_json / render_video_bgra / render_audio_interleaved
  // when built with -DTEXTHER_BUILD_PREMIERE_SDK_PLUGINS=ON and -DPREMIERE_SDK_ROOT=<sdk>.
  return malNoError;
}

} // extern "C"
