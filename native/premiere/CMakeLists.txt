# spec: NATIVE_STACK §8
if(TEXTHER_BUILD_PREMIERE_SDK_PLUGINS)
  add_subdirectory(control_surface)
  add_subdirectory(importer)
  add_subdirectory(extendscript_lib)
elseif(TEXTHER_BUILD_ES_LIB_STANDALONE)
  add_subdirectory(extendscript_lib)
endif()
