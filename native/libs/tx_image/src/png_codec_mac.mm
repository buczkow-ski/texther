// spec: NATIVE_STACK §6.4, §7 (macOS ImageIO PNG/TIFF/PSD/WebP codec)
#include "tx/image/png_codec.hpp"

#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>

#include <algorithm>
#include <cmath>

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
      static_cast<uint32_t>(kCGImageAlphaPremultipliedLast) | static_cast<uint32_t>(kCGBitmapByteOrder32Big));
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
        static_cast<uint32_t>(kCGImageAlphaPremultipliedLast) | static_cast<uint32_t>(kCGBitmapByteOrder32Big));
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

RgbaImage resize_rgba_max_width(const RgbaImage& img, int max_width) {
  if (max_width <= 0 || img.width <= max_width || img.width <= 0 || img.height <= 0 ||
      img.rgba.size() != static_cast<size_t>(img.width) * static_cast<size_t>(img.height) * 4U) {
    return img;
  }
  const int dst_w = max_width;
  const int dst_h = std::max(1, static_cast<int>(std::llround(
      static_cast<double>(img.height) * static_cast<double>(dst_w) / static_cast<double>(img.width))));

  RgbaImage out;
  out.width = dst_w;
  out.height = dst_h;
  out.rgba.resize(static_cast<size_t>(dst_w) * static_cast<size_t>(dst_h) * 4U);

  const double sx = static_cast<double>(img.width) / static_cast<double>(dst_w);
  const double sy = static_cast<double>(img.height) / static_cast<double>(dst_h);

  for (int y = 0; y < dst_h; ++y) {
    const double fy = (static_cast<double>(y) + 0.5) * sy - 0.5;
    const int y0 = std::clamp(static_cast<int>(std::floor(fy)), 0, img.height - 1);
    const int y1 = std::min(img.height - 1, y0 + 1);
    const double wy = std::clamp(fy - static_cast<double>(y0), 0.0, 1.0);
    for (int x = 0; x < dst_w; ++x) {
      const double fx = (static_cast<double>(x) + 0.5) * sx - 0.5;
      const int x0 = std::clamp(static_cast<int>(std::floor(fx)), 0, img.width - 1);
      const int x1 = std::min(img.width - 1, x0 + 1);
      const double wx = std::clamp(fx - static_cast<double>(x0), 0.0, 1.0);

      const uint8_t* p00 = img.rgba.data() + (static_cast<size_t>(y0) * static_cast<size_t>(img.width) + static_cast<size_t>(x0)) * 4U;
      const uint8_t* p10 = img.rgba.data() + (static_cast<size_t>(y0) * static_cast<size_t>(img.width) + static_cast<size_t>(x1)) * 4U;
      const uint8_t* p01 = img.rgba.data() + (static_cast<size_t>(y1) * static_cast<size_t>(img.width) + static_cast<size_t>(x0)) * 4U;
      const uint8_t* p11 = img.rgba.data() + (static_cast<size_t>(y1) * static_cast<size_t>(img.width) + static_cast<size_t>(x1)) * 4U;
      uint8_t* dst = out.rgba.data() + (static_cast<size_t>(y) * static_cast<size_t>(dst_w) + static_cast<size_t>(x)) * 4U;

      for (int c = 0; c < 4; ++c) {
        const double top = static_cast<double>(p00[c]) * (1.0 - wx) + static_cast<double>(p10[c]) * wx;
        const double bot = static_cast<double>(p01[c]) * (1.0 - wx) + static_cast<double>(p11[c]) * wx;
        const double val = top * (1.0 - wy) + bot * wy;
        dst[c] = static_cast<uint8_t>(std::clamp(static_cast<int>(std::llround(val)), 0, 255));
      }
    }
  }
  return out;
}

} // namespace tx::image
