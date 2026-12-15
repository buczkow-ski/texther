# spec: NATIVE_STACK §2, §3, §9, §9.5
set(HELPER_SOURCES
  src/main.cpp
  src/cli/commands.cpp
  src/app/events.cpp
  src/app/scheduler.cpp
  src/app/jobs/jobs.cpp
  src/app/daemon.cpp
  src/api/types.cpp
  src/api/auth.cpp
  src/api/routes.cpp
  src/api/routes_mcp.cpp
  src/mcp/versions.cpp
  src/mcp/jsonrpc.cpp
  src/mcp/stdio.cpp
  src/mcp/relay.cpp
)

if(WIN32)
  list(APPEND HELPER_SOURCES resources/win/TextherHelper.rc)
endif()

add_executable(TextherHelper ${HELPER_SOURCES})
target_include_directories(TextherHelper PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_link_libraries(TextherHelper PRIVATE
  tx_base
  tx_net
  tx_audio
  tx_stt
  tx_vision
  tx_video
  tx_image
  tx_platform
)
target_compile_definitions(TextherHelper PRIVATE
  TEXTHER_VERSION="${PROJECT_VERSION}"
  $<$<STREQUAL:${TEXTHER_GPU_RESOLVED},VULKAN>:TX_GPU_VULKAN=1>
  $<$<STREQUAL:${TEXTHER_GPU_RESOLVED},METAL>:TX_GPU_METAL=1>
)
target_compile_features(TextherHelper PRIVATE cxx_std_20)
tx_set_warnings(TextherHelper)

if(MSVC)
  # TextherHelper.rc already embeds resources/win/app.manifest as RT_MANIFEST (ID 1)
  target_link_options(TextherHelper PRIVATE "/MANIFEST:NO")
endif()

if(APPLE)
  tx_configure_mac_app(TextherHelper "${CMAKE_CURRENT_SOURCE_DIR}/resources/mac/Info.plist.in")
endif()

install(TARGETS TextherHelper
  RUNTIME DESTINATION "bin/${TEXTHER_INSTALL_PLAT}" COMPONENT runtime
  BUNDLE  DESTINATION "bin/${TEXTHER_INSTALL_PLAT}" COMPONENT runtime
)

if(WIN32)
  # Install whisper.dll + all ggml*.dll (incl. ggml-cpu-* and ggml-vulkan dynamic backend DLLs)
  # alongside TextherHelper.exe under the runtime component.
  install(FILES $<TARGET_RUNTIME_DLLS:TextherHelper>
    DESTINATION "bin/${TEXTHER_INSTALL_PLAT}"
    COMPONENT runtime
  )
  if(TARGET whisper)
    install(DIRECTORY "$<TARGET_FILE_DIR:whisper>/"
      DESTINATION "bin/${TEXTHER_INSTALL_PLAT}"
      COMPONENT runtime
      FILES_MATCHING
      PATTERN "whisper*.dll"
      PATTERN "ggml*.dll"
    )
  endif()
endif()
