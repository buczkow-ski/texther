// spec: NATIVE_STACK §8.3 (SDK-independent Control Surface command bridge core)
#pragma once

#include <atomic>
#include <filesystem>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace tx::cs {

struct CsHost {
  virtual ~CsHost() = default;
  virtual bool execute_command(std::string_view id) = 0;
  virtual bool play() = 0;
  virtual bool stop() = 0;
  virtual std::vector<std::string> available_commands() = 0;
};

struct CsRequest {
  std::string req_id;
  std::string op; // command | play | stop | list
  std::string command_id;
};

struct CsResponse {
  std::string req_id;
  bool ok = false;
  std::string error;
  std::vector<std::string> commands;
};

// Pure dispatcher (unit-tested without network or Premiere SDK)
CsResponse handle_request(const CsRequest& req, CsHost& host);

class ControlSurfaceBridge {
public:
  ControlSurfaceBridge(CsHost& host, std::filesystem::path session_file);
  ~ControlSurfaceBridge();

  void start();
  void stop();

private:
  void poll_loop();

  CsHost& host_;
  std::filesystem::path session_file_;
  std::atomic<bool> running_{false};
  std::jthread worker_;
};

} // namespace tx::cs
