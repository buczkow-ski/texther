// spec: NATIVE_STACK §8.1 (THE ONLY header in Texther that includes Adobe PrSDK headers)
#pragma once

#if defined(TX_HAVE_PREMIERE_SDK)
#include "PrSDKEntry.h"
#include "PrSDKImport.h"
#include "PrSDKPPixSuite.h"
#include "PrSDKControlSurfaceSuite.h"
#else
// Minimal fallback declarations only for non-SDK inspection; real builds require TX_HAVE_PREMIERE_SDK.
#include <cstdint>
using csSDK_int32 = int32_t;
using csSDK_int64 = int64_t;
using prMALError = int32_t;
constexpr prMALError malNoError = 0;
constexpr prMALError imUnsupported = -1;
#endif
