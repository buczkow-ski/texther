// spec: NATIVE_STACK §7, BUILD_AND_INSTALL §5.3 (macOS AXIsProcessTrustedWithOptions)
#include "tx/platform/permissions.hpp"

#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>

namespace tx::platform {

std::string check_accessibility_permission() {
  return AXIsProcessTrusted() ? "granted" : "denied";
}

bool prompt_accessibility_permission() {
  @autoreleasepool {
    NSDictionary* opts = @{(__bridge id)kAXTrustedCheckOptionPrompt : @YES};
    return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)opts);
  }
}

} // namespace tx::platform
