// spec: NATIVE_STACK §6.2
#pragma once

#include <vector>

#include "tx/vision/image.hpp"

namespace tx::vision {

struct PyramidLevel {
  Gray32f img;
  Gray32f gx;
  Gray32f gy;
};

struct ImagePyramid {
  std::vector<PyramidLevel> levels;
  [[nodiscard]] bool empty() const noexcept { return levels.empty(); }
};

ImagePyramid build_pyramid(const Gray32f& base, int num_levels = 4);

} // namespace tx::vision
