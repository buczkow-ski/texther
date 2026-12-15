// spec: NATIVE_STACK §7, ARCHITECTURE §4.4 (macOS CoreText system fonts)
#include "tx/platform/fonts.hpp"

#import <CoreText/CoreText.h>
#import <Foundation/Foundation.h>

#include <algorithm>
#include <set>

namespace tx::platform {

std::vector<FontFamily> list_system_fonts() {
  std::vector<FontFamily> out;
  @autoreleasepool {
    CFArrayRef families = CTFontManagerCopyAvailableFontFamilyNames();
    if (!families) return out;
    const CFIndex n = CFArrayGetCount(families);
    out.reserve(static_cast<size_t>(n));
    for (CFIndex i = 0; i < n; ++i) {
      NSString* fam = (__bridge NSString*)CFArrayGetValueAtIndex(families, i);
      if (!fam) continue;
      FontFamily ff;
      ff.family = fam.UTF8String;
      NSDictionary* attrs = @{(id)kCTFontFamilyNameAttribute : fam};
      CTFontDescriptorRef desc = CTFontDescriptorCreateWithAttributes((__bridge CFDictionaryRef)attrs);
      if (desc) {
        CFArrayRef matches = CTFontDescriptorCreateMatchingFontDescriptors(desc, nullptr);
        std::set<std::string> style_set;
        if (matches) {
          const CFIndex m = CFArrayGetCount(matches);
          for (CFIndex j = 0; j < m; ++j) {
            CTFontDescriptorRef d = (CTFontDescriptorRef)CFArrayGetValueAtIndex(matches, j);
            NSString* style = (__bridge_transfer NSString*)CTFontDescriptorCopyAttribute(d, kCTFontStyleNameAttribute);
            if (style) style_set.insert(style.UTF8String);
          }
          CFRelease(matches);
        }
        CFRelease(desc);
        ff.styles.assign(style_set.begin(), style_set.end());
      }
      out.push_back(std::move(ff));
    }
    CFRelease(families);
  }
  std::sort(out.begin(), out.end(), [](const FontFamily& a, const FontFamily& b) { return a.family < b.family; });
  return out;
}

} // namespace tx::platform
