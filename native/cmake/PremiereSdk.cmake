# spec: NATIVE_STACK §8.1
set(PREMIERE_SDK_ROOT "" CACHE PATH "Root of the Adobe Premiere Pro C++ SDK (contains Examples/Headers)")
set(PRSDK_PIPLTOOL "" CACHE FILEPATH "Optional path to Adobe PiPLtool.exe on Windows")

find_path(PRSDK_HEADERS PrSDKImport.h
  HINTS "${PREMIERE_SDK_ROOT}/Examples/Headers"
  NO_DEFAULT_PATH
)

if(TEXTHER_BUILD_PREMIERE_SDK_PLUGINS AND NOT PRSDK_HEADERS)
  message(FATAL_ERROR
    "TEXTHER_BUILD_PREMIERE_SDK_PLUGINS=ON but PrSDKImport.h not found under PREMIERE_SDK_ROOT='${PREMIERE_SDK_ROOT}'.\n"
    "Download the Premiere Pro SDK from Adobe Developer, then pass -DPREMIERE_SDK_ROOT=<path>."
  )
endif()

if(PRSDK_HEADERS)
  message(STATUS "Adobe Premiere Pro SDK headers found: ${PRSDK_HEADERS}")
  if(WIN32 AND NOT PRSDK_PIPLTOOL)
    find_program(PRSDK_PIPLTOOL NAMES PiPLtool.exe PiPLtool
      HINTS "${PREMIERE_SDK_ROOT}/Examples/Resources" "${PREMIERE_SDK_ROOT}/Examples/Resources/Win"
      NO_DEFAULT_PATH
    )
  endif()
endif()

# Helper to compile PiPL .r resource files for Premiere MediaCore plug-ins
function(tx_add_premiere_pipl target_name r_file)
  get_filename_component(_stem "${r_file}" NAME_WE)
  if(WIN32)
    if(PRSDK_PIPLTOOL)
      set(_pp_file "${CMAKE_CURRENT_BINARY_DIR}/${_stem}.rr")
      set(_rc_file "${CMAKE_CURRENT_BINARY_DIR}/${_stem}PiPL.rc")
      add_custom_command(
        OUTPUT "${_pp_file}"
        COMMAND ${CMAKE_CXX_COMPILER} /nologo /EP /DWIN32 /I"${PRSDK_HEADERS}" "${r_file}" > "${_pp_file}"
        DEPENDS "${r_file}"
        COMMENT "Preprocessing PiPL ${r_file}"
      )
      add_custom_command(
        OUTPUT "${_rc_file}"
        COMMAND "${PRSDK_PIPLTOOL}" "${_pp_file}" "${_rc_file}"
        DEPENDS "${_pp_file}"
        COMMENT "Generating PiPL resource ${_rc_file}"
      )
      target_sources(${target_name} PRIVATE "${_rc_file}")
    else()
      message(WARNING "PiPLtool.exe not found; skipping PiPL compilation for ${target_name}")
    endif()
  elseif(APPLE)
    find_program(TX_REZ NAMES Rez HINTS /usr/bin)
    if(TX_REZ)
      set(_rsrc_file "${CMAKE_CURRENT_BINARY_DIR}/${_stem}.rsrc")
      add_custom_command(
        OUTPUT "${_rsrc_file}"
        COMMAND xcrun Rez -d __MACH__ -useDF -i "${PRSDK_HEADERS}" -o "${_rsrc_file}" "${r_file}"
        DEPENDS "${r_file}"
        COMMENT "Compiling macOS PiPL resource ${_rsrc_file}"
      )
      target_sources(${target_name} PRIVATE "${_rsrc_file}")
      set_source_files_properties("${_rsrc_file}" PROPERTIES MACOSX_PACKAGE_LOCATION "Resources")
    endif()
  endif()
endfunction()
