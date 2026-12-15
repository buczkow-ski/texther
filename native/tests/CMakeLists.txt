# spec: PLAN Phase 20, NATIVE_STACK §10 (Native C++20 unit tests registered with CTest)

function(tx_add_unit_test target_name src_file)
  add_executable(${target_name} ${src_file})
  target_compile_features(${target_name} PRIVATE cxx_std_20)
  tx_set_warnings(${target_name})
  if(WIN32)
    # Place test binaries alongside built runtime DLLs if needed
    set_target_properties(${target_name} PROPERTIES
      RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
    )
  endif()
  add_test(NAME ${target_name} COMMAND ${target_name})
endfunction()

tx_add_unit_test(test_word_assembler test_word_assembler.cpp)
target_link_libraries(test_word_assembler PRIVATE tx_stt tx_base)

tx_add_unit_test(test_silence test_silence.cpp)
target_link_libraries(test_silence PRIVATE tx_audio tx_base)

tx_add_unit_test(test_edl_mixer test_edl_mixer.cpp)
target_link_libraries(test_edl_mixer PRIVATE tx_audio tx_base)

if(WIN32 AND NOT TEXTHER_PORTABLE_ONLY)
  tx_add_unit_test(test_clipboard_dib test_clipboard_dib.cpp)
  target_link_libraries(test_clipboard_dib PRIVATE tx_platform tx_image tx_base)
endif()
