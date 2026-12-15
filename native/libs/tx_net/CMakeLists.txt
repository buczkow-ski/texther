# spec: NATIVE_STACK §2, §3, §9.2
set(TX_NET_SOURCES
  src/socket.cpp
  src/http_parser.cpp
  src/router.cpp
  src/websocket.cpp
  src/http_server.cpp
)

if(APPLE AND NOT TEXTHER_PORTABLE_ONLY)
  list(APPEND TX_NET_SOURCES src/http_client_mac.mm)
else()
  list(APPEND TX_NET_SOURCES src/http_client.cpp)
endif()

add_library(tx_net STATIC ${TX_NET_SOURCES})
target_include_directories(tx_net PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(tx_net PUBLIC tx_base)
target_compile_features(tx_net PUBLIC cxx_std_20)
tx_set_warnings(tx_net)

if(WIN32)
  target_link_libraries(tx_net PRIVATE ws2_32 winhttp)
elseif(APPLE AND NOT TEXTHER_PORTABLE_ONLY)
  find_library(FOUNDATION_FW Foundation REQUIRED)
  target_link_libraries(tx_net PRIVATE ${FOUNDATION_FW})
endif()
