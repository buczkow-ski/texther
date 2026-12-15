# spec: NATIVE_STACK §2, §3, BUILD_AND_INSTALL §4.3, §4.5
function(tx_configure_mac_app target_name plist_template)
  set(_plist_out "${CMAKE_CURRENT_BINARY_DIR}/${target_name}-Info.plist")
  set(TEXTHER_BUNDLE_VERSION "${PROJECT_VERSION}")
  set(TEXTHER_BUNDLE_IDENTIFIER "com.texther.helper")
  configure_file("${plist_template}" "${_plist_out}" @ONLY)

  set_target_properties(${target_name} PROPERTIES
    MACOSX_BUNDLE TRUE
    MACOSX_BUNDLE_INFO_PLIST "${_plist_out}"
    XCODE_ATTRIBUTE_CODE_SIGN_ENTITLEMENTS "${CMAKE_SOURCE_DIR}/helper/resources/mac/entitlements.plist"
    INSTALL_RPATH "@executable_path/../Frameworks"
    BUILD_WITH_INSTALL_RPATH TRUE
  )
endfunction()

function(tx_configure_mac_premiere_bundle target_name bundle_id)
  set_target_properties(${target_name} PROPERTIES
    BUNDLE TRUE
    BUNDLE_EXTENSION "bundle"
    MACOSX_BUNDLE_BUNDLE_NAME "${target_name}"
    MACOSX_BUNDLE_GUI_IDENTIFIER "${bundle_id}"
    MACOSX_BUNDLE_BUNDLE_VERSION "${PROJECT_VERSION}"
    MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
  )
endfunction()
