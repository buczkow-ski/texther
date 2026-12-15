// spec: NATIVE_STACK §7, ARCHITECTURE §4.4 (macOS NSPasteboard PNG / TIFF -> PNG)
#include "tx/platform/clipboard.hpp"

#import <AppKit/AppKit.h>

#include "tx/base/fs.hpp"
#include "tx/base/strings.hpp"

namespace tx::platform {

namespace {
std::filesystem::path unique_png_path(const std::filesystem::path& dir, const std::string& basename) {
  std::string stem = basename.empty() ? "paste" : basename;
  if (tx::ends_with(tx::to_lower_ascii(stem), ".png")) stem.resize(stem.size() - 4);
  std::error_code ec;
  auto p = dir / tx::path_from_utf8(stem + ".png");
  if (!std::filesystem::exists(p, ec)) return p;
  for (int n = 2; n < 10000; ++n) {
    p = dir / tx::path_from_utf8(stem + "-" + std::to_string(n) + ".png");
    if (!std::filesystem::exists(p, ec)) return p;
  }
  return p;
}
} // namespace

ClipboardState query_clipboard_state() {
  ClipboardState st;
  @autoreleasepool {
    NSPasteboard* pb = [NSPasteboard generalPasteboard];
    NSData* png = [pb dataForType:NSPasteboardTypePNG];
    if (png && png.length > 0) {
      st.has_image = true;
      st.formats.push_back("public.png");
      NSBitmapImageRep* rep = [NSBitmapImageRep imageRepWithData:png];
      if (rep) {
        st.width = static_cast<int>(rep.pixelsWide);
        st.height = static_cast<int>(rep.pixelsHigh);
      }
    }
    NSData* tiff = [pb dataForType:NSPasteboardTypeTIFF];
    if (tiff && tiff.length > 0) {
      st.has_image = true;
      st.formats.push_back("public.tiff");
      if (!st.width) {
        NSBitmapImageRep* rep = [NSBitmapImageRep imageRepWithData:tiff];
        if (rep) {
          st.width = static_cast<int>(rep.pixelsWide);
          st.height = static_cast<int>(rep.pixelsHigh);
        }
      }
    }
  }
  return st;
}

Result<SavedClipboardImage> save_clipboard_image(const std::filesystem::path& dir,
                                                 const std::string& basename) {
  @autoreleasepool {
    auto mk = tx::fs::ensure_dir(dir);
    if (!mk) return mk.error();
    NSPasteboard* pb = [NSPasteboard generalPasteboard];
    NSData* png_data = [pb dataForType:NSPasteboardTypePNG];
    if (!png_data || png_data.length == 0) {
      NSData* tiff = [pb dataForType:NSPasteboardTypeTIFF];
      if (tiff && tiff.length > 0) {
        NSBitmapImageRep* rep = [NSBitmapImageRep imageRepWithData:tiff];
        if (rep) {
          png_data = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        }
      }
    }
    if (!png_data || png_data.length == 0) {
      return make_error("NOT_FOUND", "No image on clipboard");
    }
    NSBitmapImageRep* rep = [NSBitmapImageRep imageRepWithData:png_data];
    const int w = rep ? static_cast<int>(rep.pixelsWide) : 0;
    const int h = rep ? static_cast<int>(rep.pixelsHigh) : 0;
    const auto dst = unique_png_path(dir, basename);
    const uint8_t* ptr = static_cast<const uint8_t*>(png_data.bytes);
    auto wr = tx::fs::write_atomic(dst, std::span<const uint8_t>(ptr, png_data.length), false);
    if (!wr) return wr.error();
    return SavedClipboardImage{dst, w, h};
  }
}

} // namespace tx::platform
