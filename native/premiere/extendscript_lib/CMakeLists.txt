# spec: NATIVE_STACK §8.4 (Supports TEXTHER_BUILD_ES_LIB_STANDALONE=ON without SDK)
if(APPLE)
  add_library(TX_ExtendScriptLib SHARED plugin.cpp)
  set_target_properties(TX_ExtendScriptLib PROPERTIES
    FRAMEWORK TRUE
    FRAMEWORK_VERSION A
    MACOSX_FRAMEWORK_IDENTIFIER "com.texther.premiere.extendscriptlib"
    MACOSX_FRAMEWORK_SHORT_VERSION_STRING "${PROJECT_VERSION}"
    MACOSX_FRAMEWORK_BUNDLE_VERSION "${PROJECT_VERSION}"
  )
else()
  add_library(TX_ExtendScriptLib SHARED plugin.cpp)
  set_target_properties(TX_ExtendScriptLib PROPERTIES PREFIX "")
endif()

target_include_directories(TX_ExtendScriptLib PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
target_link_libraries(TX_ExtendScriptLib PRIVATE tx_base)
target_compile_definitions(TX_ExtendScriptLib PRIVATE TEXTHER_VERSION="${PROJECT_VERSION}")
target_compile_features(TX_ExtendScriptLib PRIVATE cxx_std_20)
tx_set_warnings(TX_ExtendScriptLib)

install(TARGETS TX_ExtendScriptLib
  LIBRARY DESTINATION "bin/${TEXTHER_INSTALL_PLAT}"
  RUNTIME DESTINATION "bin/${TEXTHER_INSTALL_PLAT}"
  FRAMEWORK DESTINATION "bin/${TEXTHER_INSTALL_PLAT}"
)
