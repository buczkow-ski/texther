// spec: NATIVE_STACK §7, ARCHITECTURE §4.1
#pragma once

#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>

#include "tx/base/result.hpp"

namespace tx::platform {

uint32_t current_pid();
int physical_core_count();
std::filesystem::path executable_path();
std::filesystem::path executable_dir();

class SingleInstanceLock {
public:
  SingleInstanceLock();
  ~SingleInstanceLock();

  SingleInstanceLock(const SingleInstanceLock&) = delete;
  SingleInstanceLock& operator=(const SingleInstanceLock&) = delete;

  // Returns ok(true) if lock acquired, ok(false) if another instance holds it.
  Result<bool> try_acquire(const std::filesystem::path& lock_file);
  void release();

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

class ParentWatcher {
public:
  ParentWatcher();
  ~ParentWatcher();

  ParentWatcher(const ParentWatcher&) = delete;
  ParentWatcher& operator=(const ParentWatcher&) = delete;

  void start(uint32_t parent_pid, std::function<void()> on_parent_exit);
  void stop();

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

} // namespace tx::platform
