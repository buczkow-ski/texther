# spec: NATIVE_STACK §2, §3, §7
set(TX_PLATFORM_PORTABLE_SOURCES
  src/accelerator.cpp
  src/smart_paste_policy.cpp
  src/adobe_apps.cpp
)

add_library(tx_platform_portable STATIC ${TX_PLATFORM_PORTABLE_SOURCES})
target_include_directories(tx_platform_portable PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(tx_platform_portable PUBLIC tx_base)
target_compile_features(tx_platform_portable PUBLIC cxx_std_20)
tx_set_warnings(tx_platform_portable)

if(NOT TEXTHER_PORTABLE_ONLY)
  if(WIN32)
    set(TX_PLATFORM_OS_SOURCES
      win/paths_win.cpp
      win/process_win.cpp
      win/security_win.cpp
      win/hotkeys_win.cpp
      win/keyboard_hook_win.cpp
      win/clipboard_win.cpp
      win/focus_watcher_win.cpp
      win/ui_focus_win.cpp
      win/keystroke_win.cpp
      win/permissions_win.cpp
      win/uri_scheme_win.cpp
      win/fonts_win.cpp
    )
  elseif(APPLE)
    set(TX_PLATFORM_OS_SOURCES
      mac/paths_mac.mm
      mac/process_mac.mm
      mac/security_mac.mm
      mac/hotkeys_mac.mm
      mac/keyboard_hook_mac.mm
      mac/clipboard_mac.mm
      mac/focus_watcher_mac.mm
      mac/ui_focus_mac.mm
      mac/keystroke_mac.mm
      mac/permissions_mac.mm
      mac/uri_scheme_mac.mm
      mac/fonts_mac.mm
    )
  endif()

  add_library(tx_platform STATIC ${TX_PLATFORM_OS_SOURCES})
  target_include_directories(tx_platform PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
  target_link_libraries(tx_platform PUBLIC tx_base tx_image tx_platform_portable)
  target_compile_features(tx_platform PUBLIC cxx_std_20)
  tx_set_warnings(tx_platform)

  if(WIN32)
    target_link_libraries(tx_platform PRIVATE shell32 user32 advapi32 ole32 oleaut32 dwrite windowscodecs)
  elseif(APPLE)
    find_library(APPKIT_FW AppKit REQUIRED)
    find_library(CARBON_FW Carbon REQUIRED)
    find_library(CORETEXT_FW CoreText REQUIRED)
    find_library(APPLICATION_SERVICES_FW ApplicationServices REQUIRED)
    find_library(FOUNDATION_FW Foundation REQUIRED)
    target_link_libraries(tx_platform PRIVATE
      ${APPKIT_FW} ${CARBON_FW} ${CORETEXT_FW} ${APPLICATION_SERVICES_FW} ${FOUNDATION_FW}
    )
  endif()
endif()
