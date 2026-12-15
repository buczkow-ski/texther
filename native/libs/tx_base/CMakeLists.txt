# spec: NATIVE_STACK §2, §3
add_library(tx_base STATIC
  src/log.cpp
  src/json.cpp
  src/strings.cpp
  src/fs.cpp
  src/time.cpp
  src/uuid.cpp
  src/base64.cpp
  src/crypto.cpp
  src/thread_pool.cpp
)

target_include_directories(tx_base PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_compile_features(tx_base PUBLIC cxx_std_20)
tx_set_warnings(tx_base)

if(WIN32)
  target_link_libraries(tx_base PRIVATE bcrypt advapi32)
elseif(APPLE)
  find_library(SECURITY_FW Security REQUIRED)
  target_link_libraries(tx_base PRIVATE ${SECURITY_FW})
endif()
