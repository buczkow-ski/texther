// spec: NATIVE_STACK §6.2
#include "tx/vision/pyramid.hpp"

#include <algorithm>

#include "tx/vision/blur.hpp"

namespace tx::vision {

namespace {
Gray32f downsample_2x(const Gray32f& src) {
  const Gray32f blurred = binomial_blur_5(src);
  const int nw = std::max(1, src.width / 2);
  const int nh = std::max(1, src.height / 2);
  Gray32f dst(nw, nh);
  for (int y = 0; y < nh; ++y) {
    const int sy = std::min(src.height - 1, y * 2);
    for (int x = 0; x < nw; ++x) {
      const int sx = std::min(src.width - 1, x * 2);
      dst.at(x, y) = blurred.at(sx, sy);
    }
  }
  return dst;
}
} // namespace

ImagePyramid build_pyramid(const Gray32f& base, int num_levels) {
  ImagePyramid pyr;
  if (base.empty() || num_levels <= 0) return pyr;

  pyr.levels.reserve(static_cast<size_t>(num_levels));
  Gray32f cur = base;
  for (int lvl = 0; lvl < num_levels; ++lvl) {
    PyramidLevel pl;
    pl.img = cur;
    scharr_gradients(pl.img, pl.gx, pl.gy);
    pyr.levels.push_back(std::move(pl));
    if (cur.width < 16 || cur.height < 16) break;
    cur = downsample_2x(cur);
  }
  return pyr;
}

} // namespace tx::vision
