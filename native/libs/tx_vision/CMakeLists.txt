# spec: NATIVE_STACK §2, §3, §6
add_library(tx_vision STATIC
  src/image.cpp
  src/resize.cpp
  src/blur.cpp
  src/pyramid.cpp
  src/features.cpp
  src/klt.cpp
  src/homography.cpp
  src/similarity.cpp
  src/ransac.cpp
  src/tracker.cpp
  src/alpha_bounds.cpp
  src/banner_detect.cpp
)

target_include_directories(tx_vision PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(tx_vision PUBLIC tx_base tx_image)
target_compile_features(tx_vision PUBLIC cxx_std_20)
tx_set_warnings(tx_vision)
