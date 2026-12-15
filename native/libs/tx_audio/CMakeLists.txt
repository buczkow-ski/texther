# spec: NATIVE_STACK §2, §3, §5, §12
include(CheckIncludeFiles)

set(TX_AUDIO_SOURCES
  src/miniaudio_decoder.cpp
  src/resample.cpp
  src/edl_mixer.cpp
  src/wav_writer.cpp
  src/peaks.cpp
  src/silence.cpp
  src/breath.cpp
)

if(APPLE AND NOT TEXTHER_PORTABLE_ONLY)
  list(APPEND TX_AUDIO_SOURCES src/avf_decoder.mm)
else()
  list(APPEND TX_AUDIO_SOURCES src/mf_decoder.cpp)
  if(WIN32 AND NOT TEXTHER_PORTABLE_ONLY)
    check_include_files("windows.h;mfapi.h;mfidl.h;mfreadwrite.h" TX_HAVE_MF_HEADER LANGUAGE CXX)
  endif()
endif()

add_library(tx_audio STATIC ${TX_AUDIO_SOURCES})
target_include_directories(tx_audio PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(tx_audio PUBLIC tx_base)
target_compile_features(tx_audio PUBLIC cxx_std_20)
tx_set_warnings(tx_audio)

if(TX_HAVE_MINIAUDIO)
  target_link_libraries(tx_audio PRIVATE tx_miniaudio)
  target_compile_definitions(tx_audio PRIVATE TX_HAVE_MINIAUDIO=1)
endif()

if(WIN32 AND NOT TEXTHER_PORTABLE_ONLY AND TX_HAVE_MF_HEADER)
  target_compile_definitions(tx_audio PRIVATE TX_HAVE_MF=1)
  target_link_libraries(tx_audio PRIVATE mfplat mfreadwrite mfuuid ole32)
elseif(APPLE AND NOT TEXTHER_PORTABLE_ONLY)
  find_library(AVFOUNDATION_FW AVFoundation REQUIRED)
  find_library(COREMEDIA_FW CoreMedia REQUIRED)
  find_library(FOUNDATION_FW Foundation REQUIRED)
  target_link_libraries(tx_audio PRIVATE ${AVFOUNDATION_FW} ${COREMEDIA_FW} ${FOUNDATION_FW})
endif()
