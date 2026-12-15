# spec: NATIVE_STACK §8.3
add_library(TX_ControlSurface MODULE
  cs_core.cpp
  plugin.cpp
)

target_include_directories(TX_ControlSurface
  PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CMAKE_CURRENT_SOURCE_DIR}/../sdk_shim/include"
    "${PRSDK_HEADERS}"
)
target_link_libraries(TX_ControlSurface PRIVATE tx_base tx_net)
target_compile_definitions(TX_ControlSurface PRIVATE TX_HAVE_PREMIERE_SDK=1)
target_compile_features(TX_ControlSurface PRIVATE cxx_std_20)
tx_set_warnings(TX_ControlSurface)

if(WIN32)
  set_target_properties(TX_ControlSurface PROPERTIES SUFFIX ".prm" PREFIX "")
elseif(APPLE)
  tx_configure_mac_premiere_bundle(TX_ControlSurface "com.texther.premiere.controlsurface")
endif()

install(TARGETS TX_ControlSurface
  LIBRARY DESTINATION "premiere-plugins/${TEXTHER_INSTALL_PLAT}"
  RUNTIME DESTINATION "premiere-plugins/${TEXTHER_INSTALL_PLAT}"
  BUNDLE  DESTINATION "premiere-plugins/${TEXTHER_INSTALL_PLAT}"
)
