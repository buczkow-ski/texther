# spec: NATIVE_STACK §12, BUILD_AND_INSTALL §4.1, §4.4
# Local dev-box toolchain using ziglang bundled clang + libc++ + mingw-w64 headers.
set(CMAKE_SYSTEM_NAME Windows)
set(CMAKE_SYSTEM_PROCESSOR x86_64)

get_filename_component(_repo_root "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)
set(CMAKE_C_COMPILER "${_repo_root}/scripts/zig-cc.cmd" CACHE FILEPATH "" FORCE)
set(CMAKE_CXX_COMPILER "${_repo_root}/scripts/zig-cxx.cmd" CACHE FILEPATH "" FORCE)

set(CMAKE_C_FLAGS_INIT "-target x86_64-windows-gnu")
set(CMAKE_CXX_FLAGS_INIT "-target x86_64-windows-gnu")
set(CMAKE_EXE_LINKER_FLAGS_INIT "-target x86_64-windows-gnu")
set(CMAKE_SHARED_LINKER_FLAGS_INIT "-target x86_64-windows-gnu")
