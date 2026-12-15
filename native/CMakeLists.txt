# spec: NATIVE_STACK §2, §3, §8, BUILD_AND_INSTALL §4, §8
cmake_minimum_required(VERSION 3.28)

project(Texther VERSION 0.1.0 LANGUAGES C CXX)

if(APPLE)
  enable_language(OBJC OBJCXX)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

list(APPEND CMAKE_MODULE_PATH "${CMAKE_CURRENT_SOURCE_DIR}/cmake")

include(versions)
include(TextherOptions)
include(TextherWarnings)
include(ThirdParty)
include(PremiereSdk)
if(APPLE)
  include(MacBundle)
endif()

if(TEXTHER_BUILD_TESTS)
  enable_testing()
endif()

# Core portable libraries
add_subdirectory(libs/tx_base)
add_subdirectory(libs/tx_net)
add_subdirectory(libs/tx_image)
add_subdirectory(libs/tx_audio)
add_subdirectory(libs/tx_vision)
add_subdirectory(libs/tx_stt)
add_subdirectory(libs/tx_platform)

if(NOT TEXTHER_PORTABLE_ONLY)
  add_subdirectory(libs/tx_video)
endif()

if(TEXTHER_BUILD_HELPER AND NOT TEXTHER_PORTABLE_ONLY)
  add_subdirectory(helper)
endif()

# Optional Adobe Premiere Pro SDK plug-ins / standalone ExtendScript ExternalObject
if(TEXTHER_BUILD_PREMIERE_SDK_PLUGINS OR TEXTHER_BUILD_ES_LIB_STANDALONE)
  add_subdirectory(premiere)
endif()

if(TEXTHER_BUILD_TESTS AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/CMakeLists.txt")
  add_subdirectory(tests)
endif()
