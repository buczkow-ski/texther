# spec: NATIVE_STACK §2, §3, §4
set(TX_STT_MANIFEST_SRC "${CMAKE_SOURCE_DIR}/../models/manifest.json")
set(TX_STT_MANIFEST_INC "${CMAKE_CURRENT_BINARY_DIR}/generated/models_manifest.inc")
file(MAKE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/generated")

if(EXISTS "${TX_STT_MANIFEST_SRC}")
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${TX_STT_MANIFEST_SRC}")
  file(READ "${TX_STT_MANIFEST_SRC}" TX_MANIFEST_RAW)
else()
  set(TX_MANIFEST_RAW "{\"version\":1,\"models\":[]}")
endif()
file(WRITE "${TX_STT_MANIFEST_INC}" "R\"TXMANIFEST(${TX_MANIFEST_RAW})TXMANIFEST\"")

set(TX_STT_SOURCES
  src/word_assembler.cpp
  src/chunker.cpp
  src/vad.cpp
  src/model_registry.cpp
)

if(NOT TEXTHER_PORTABLE_ONLY)
  list(APPEND TX_STT_SOURCES
    src/whisper_engine.cpp
    src/model_download.cpp
  )
endif()

add_library(tx_stt STATIC ${TX_STT_SOURCES})
target_include_directories(tx_stt
  PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include"
  PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated"
)
target_link_libraries(tx_stt PUBLIC tx_base tx_audio)
if(NOT TEXTHER_PORTABLE_ONLY)
  target_link_libraries(tx_stt PRIVATE tx_net)
endif()
target_compile_definitions(tx_stt PRIVATE TX_HAVE_EMBEDDED_MANIFEST=1)
target_compile_features(tx_stt PUBLIC cxx_std_20)
tx_set_warnings(tx_stt)

if(TX_HAVE_WHISPER)
  target_link_libraries(tx_stt PRIVATE whisper)
  target_compile_definitions(tx_stt PRIVATE
    TX_HAVE_WHISPER=1
    TEXTHER_WHISPER_VERSION="${TEXTHER_WHISPER_VERSION}"
  )
  if(TEXTHER_GGML_CPU_VARIANTS)
    target_compile_definitions(tx_stt PRIVATE TX_GGML_BACKEND_DL=1)
  endif()
endif()
