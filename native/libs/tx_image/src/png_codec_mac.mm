// spec: NATIVE_STACK §6.4, §7 (macOS ImageIO PNG/TIFF/PSD/WebP codec)
#include "tx/image/png_codec.hpp"

#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>

#include "tx/base/fs.hpp"
#include "tx/base/strings.hpp"

namespace tx::image {

namespace {

Result<RgbaImage> decode_cg_image_source(CGImageSourceRef src) {
  if (!src) return make_error("DECODE_FAILED", "CGImageSource creation failed");
  CGImageRef cg = CGImageSourceCreateImageAtIndex(src, 0, nullptr);
  if (!cg) return make_error("DECODE_FAILED", "CGImageSourceCreateImageAtIndex failed");

  const size_t w = CGImageGetWidth(cg);
  const size_t h = CGImageGetHeight(cg);
  RgbaImage out;
  out.width = static_cast<int>(w);
  out.height = static_cast<int>(h);
  out.rgba.resize(w * h * 4U, 0);

  CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(
      out.rgba.data(), w, h, 8, w * 4U, cs,
      kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGContextDrawImage(ctx, CGRectMake(0, 0, static_cast<CGFloat>(w), static_cast<CGFloat>(h)), cg);
  CGContextRelease(ctx);
  CGColorSpaceRelease(cs);
  CGImageRelease(cg);
  return out;
}

} // namespace

Result<RgbaImage> decode_image_file(const std::filesystem::path& path) {
  @autoreleasepool {
    NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:tx::path_to_utf8(path).c_str()]];
    CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, nullptr);
    auto res = decode_cg_image_source(src);
    if (src) CFRelease(src);
    return res;
  }
}

Result<RgbaImage> decode_png_bytes(std::span<const uint8_t> bytes) {
  @autoreleasepool {
    NSData* data = [NSData dataWithBytes:bytes.data() length:bytes.size()];
    CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)data, nullptr);
    auto res = decode_cg_image_source(src);
    if (src) CFRelease(src);
    return res;
  }
}

Result<std::vector<uint8_t>> encode_png_bytes(const RgbaImage& img) {
  @autoreleasepool {
    if (img.width <= 0 || img.height <= 0) return make_error("BAD_REQUEST", "Invalid image size");
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(
        const_cast<uint8_t*>(img.rgba.data()),
        static_cast<size_t>(img.width), static_cast<size_t>(img.height),
        8, static_cast<size_t>(img.width) * 4U, cs,
        kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGImageRef cg = CGBitmapContextCreateImage(ctx);
    NSMutableData* dst_data = [NSMutableData data];
    CGImageDestinationRef dst = CGImageDestinationCreateWithData(
        (__bridge CFMutableDataRef)dst_data, CFSTR("public.png"), 1, nullptr);
    CGImageDestinationAddImage(dst, cg, nullptr);
    const bool ok_fin = CGImageDestinationFinalize(dst);
    CFRelease(dst);
    CGImageRelease(cg);
    CGContextRelease(ctx);
    CGColorSpaceRelease(cs);
    if (!ok_fin) return make_error("INTERNAL", "ImageIO PNG finalize failed");
    const uint8_t* ptr = static_cast<const uint8_t*>(dst_data.bytes);
    return std::vector<uint8_t>(ptr, ptr + dst_data.length);
  }
}

Result<void> write_png_file(const std::filesystem::path& path, const RgbaImage& img) {
  auto bytes = encode_png_bytes(img);
  if (!bytes) return bytes.error();
  return tx::fs::write_atomic(path, bytes.value(), false);
}

} // namespace tx::image
