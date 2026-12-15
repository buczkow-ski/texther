# spec: NATIVE_STACK §1, §3, §4.1
# Third-party acquisition: ONLY whisper.cpp (vendored ggml) and miniaudio.
include(FetchContent)

set(TX_HAVE_WHISPER OFF CACHE INTERNAL "Whether whisper.cpp target is available")
set(TX_HAVE_MINIAUDIO OFF CACHE INTERNAL "Whether miniaudio headers are available")

# ── miniaudio (header-only) ──────────────────────────────────────────────────
FetchContent_Declare(
  miniaudio
  URL "${TEXTHER_MINIAUDIO_URL}"
  URL_HASH "SHA256=${TEXTHER_MINIAUDIO_SHA256}"
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(miniaudio)
if(NOT miniaudio_POPULATED)
  FetchContent_Populate(miniaudio)
endif()

if(EXISTS "${miniaudio_SOURCE_DIR}/miniaudio.h")
  add_library(tx_miniaudio INTERFACE)
  target_include_directories(tx_miniaudio SYSTEM INTERFACE "${miniaudio_SOURCE_DIR}")
  set(TX_HAVE_MINIAUDIO ON CACHE INTERNAL "Whether miniaudio headers are available")
endif()

# ── whisper.cpp (full target only when not portable-only) ────────────────────
if(NOT TEXTHER_PORTABLE_ONLY)
  set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
  set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
  set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
  set(WHISPER_CURL OFF CACHE BOOL "" FORCE)
  set(WHISPER_SDL2 OFF CACHE BOOL "" FORCE)
  set(WHISPER_FFMPEG OFF CACHE BOOL "" FORCE)
  set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
  set(GGML_OPENMP OFF CACHE BOOL "" FORCE)

  if(TEXTHER_GPU_RESOLVED STREQUAL "VULKAN")
    set(GGML_VULKAN ON CACHE BOOL "" FORCE)
  else()
    set(GGML_VULKAN OFF CACHE BOOL "" FORCE)
  endif()

  if(TEXTHER_GPU_RESOLVED STREQUAL "METAL")
    set(GGML_METAL ON CACHE BOOL "" FORCE)
    set(GGML_METAL_EMBED_LIBRARY ON CACHE BOOL "" FORCE)
  else()
    set(GGML_METAL OFF CACHE BOOL "" FORCE)
  endif()

  if(APPLE)
    set(GGML_ACCELERATE ON CACHE BOOL "" FORCE)
    set(GGML_BLAS ON CACHE BOOL "" FORCE)
    set(GGML_BLAS_VENDOR "Apple" CACHE STRING "" FORCE)
  endif()

  if(TEXTHER_GGML_CPU_VARIANTS)
    set(GGML_BACKEND_DL ON CACHE BOOL "" FORCE)
    set(GGML_CPU_ALL_VARIANTS ON CACHE BOOL "" FORCE)
    set(BUILD_SHARED_LIBS ON CACHE BOOL "" FORCE)
  else()
    set(GGML_BACKEND_DL OFF CACHE BOOL "" FORCE)
    set(GGML_CPU_ALL_VARIANTS OFF CACHE BOOL "" FORCE)
    set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
  endif()

  FetchContent_Declare(
    whisper
    URL "${TEXTHER_WHISPER_URL}"
    URL_HASH "SHA256=${TEXTHER_WHISPER_SHA256}"
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  )
  FetchContent_MakeAvailable(whisper)
  if(TARGET whisper)
    set(TX_HAVE_WHISPER ON CACHE INTERNAL "Whether whisper.cpp target is available")
  endif()
endif()
