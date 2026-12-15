# spec: NATIVE_STACK §2, §3, §6.1
include(CheckIncludeFiles)

set(TX_VIDEO_SOURCES
  src/png_sequence_source.cpp
)

if(APPLE)
  list(APPEND TX_VIDEO_SOURCES src/avf_frame_source.mm)
else()
  list(APPEND TX_VIDEO_SOURCES src/mf_frame_source.cpp)
  if(WIN32)
    check_include_files("windows.h;mfapi.h;mfidl.h;mfreadwrite.h" TX_VIDEO_HAVE_MF_HEADER LANGUAGE CXX)
  endif()
endif()

add_library(tx_video STATIC ${TX_VIDEO_SOURCES})
target_include_directories(tx_video PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(tx_video PUBLIC tx_base tx_image)
target_compile_features(tx_video PUBLIC cxx_std_20)
tx_set_warnings(tx_video)

if(WIN32 AND TX_VIDEO_HAVE_MF_HEADER)
  target_compile_definitions(tx_video PRIVATE TX_HAVE_MF=1)
  target_link_libraries(tx_video PRIVATE mfplat mfreadwrite mfuuid ole32)
elseif(APPLE)
  find_library(AVFOUNDATION_FW AVFoundation REQUIRED)
  find_library(COREMEDIA_FW CoreMedia REQUIRED)
  find_library(COREVIDEO_FW CoreVideo REQUIRED)
  find_library(COREGRAPHICS_FW CoreGraphics REQUIRED)
  find_library(FOUNDATION_FW Foundation REQUIRED)
  target_link_libraries(tx_video PRIVATE ${AVFOUNDATION_FW} ${COREMEDIA_FW} ${COREVIDEO_FW} ${COREGRAPHICS_FW} ${FOUNDATION_FW})
endif()
