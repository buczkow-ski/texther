// spec: NATIVE_STACK §6.2
#pragma once

#include "tx/vision/image.hpp"

namespace tx::vision {

Gray32f resize_area(const Gray32f& src, int dst_width, int dst_height);
Gray32f resize_to_width(const Gray32f& src, int target_width);

} // namespace tx::vision
