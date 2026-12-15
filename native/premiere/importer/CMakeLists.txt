# spec: NATIVE_STACK §8.2
add_library(TextherImporter MODULE
  synth_core.cpp
  plugin.cpp
)

target_include_directories(TextherImporter
  PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CMAKE_CURRENT_SOURCE_DIR}/../sdk_shim/include"
    "${PRSDK_HEADERS}"
)
target_link_libraries(TextherImporter PRIVATE tx_base)
target_compile_definitions(TextherImporter PRIVATE TX_HAVE_PREMIERE_SDK=1)
target_compile_features(TextherImporter PRIVATE cxx_std_20)
tx_set_warnings(TextherImporter)

if(WIN32)
  set_target_properties(TextherImporter PROPERTIES SUFFIX ".prm" PREFIX "")
elseif(APPLE)
  tx_configure_mac_premiere_bundle(TextherImporter "com.texther.premiere.importer")
endif()

install(TARGETS TextherImporter
  LIBRARY DESTINATION "premiere-plugins/${TEXTHER_INSTALL_PLAT}"
  RUNTIME DESTINATION "premiere-plugins/${TEXTHER_INSTALL_PLAT}"
  BUNDLE  DESTINATION "premiere-plugins/${TEXTHER_INSTALL_PLAT}"
)
