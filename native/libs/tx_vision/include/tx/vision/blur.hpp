// spec: NATIVE_STACK §6.2
#pragma once

#include "tx/vision/image.hpp"

namespace tx::vision {

Gray32f gaussian_blur(const Gray32f& src, float sigma = 0.8f);
Gray32f binomial_blur_5(const Gray32f& src);
void scharr_gradients(const Gray32f& src, Gray32f& gx, Gray32f& gy);

} // namespace tx::vision
