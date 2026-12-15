# spec: NATIVE_STACK §1, §3
function(tx_set_warnings target_name)
  if(MSVC)
    target_compile_options(${target_name} PRIVATE
      /W4
      /permissive-
      /utf-8
      /Zc:__cplusplus
      $<$<BOOL:${TEXTHER_WERROR}>:/WX>
    )
    target_compile_definitions(${target_name} PRIVATE
      NOMINMAX
      WIN32_LEAN_AND_MEAN
      _CRT_SECURE_NO_WARNINGS
    )
  else()
    target_compile_options(${target_name} PRIVATE
      -Wall
      -Wextra
      -Wpedantic
      -Wconversion
      -Wshadow
      $<$<BOOL:${TEXTHER_WERROR}>:-Werror>
    )
    if(WIN32)
      target_compile_definitions(${target_name} PRIVATE
        NOMINMAX
        WIN32_LEAN_AND_MEAN
      )
    endif()
  endif()

  if(TEXTHER_SANITIZE AND NOT MSVC)
    string(REPLACE ";" "," _san_flags "${TEXTHER_SANITIZE}")
    target_compile_options(${target_name} PRIVATE -fsanitize=${_san_flags} -fno-omit-frame-pointer)
    target_link_options(${target_name} PRIVATE -fsanitize=${_san_flags})
  endif()
endfunction()
