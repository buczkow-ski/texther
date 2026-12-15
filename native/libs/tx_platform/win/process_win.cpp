// spec: NATIVE_STACK §7, ARCHITECTURE §4.1 (Windows parent watcher, single-instance mutex, core count)
#include "tx/platform/process.hpp"

#include <atomic>
#include <thread>
#include <vector>

#include "tx/base/strings.hpp"

#ifdef _WIN32
#include <windows.h>
#include <sddl.h>
#endif

namespace tx::platform {

uint32_t current_pid() {
#ifdef _WIN32
  return static_cast<uint32_t>(GetCurrentProcessId());
#else
  return 0;
#endif
}

int physical_core_count() {
#ifdef _WIN32
  DWORD len = 0;
  GetLogicalProcessorInformationEx(RelationProcessorCore, nullptr, &len);
  if (len > 0) {
    std::vector<uint8_t> buf(len);
    if (GetLogicalProcessorInformationEx(
            RelationProcessorCore,
            reinterpret_cast<PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX>(buf.data()), &len)) {
      int cores = 0;
      DWORD off = 0;
      while (off < len) {
        auto* info = reinterpret_cast<PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX>(buf.data() + off);
        if (info->Relationship == RelationProcessorCore) ++cores;
        if (info->Size == 0) break;
        off += info->Size;
      }
      if (cores > 0) return cores;
    }
  }
#endif
  return static_cast<int>(std::max(1u, std::thread::hardware_concurrency()));
}

std::filesystem::path executable_path() {
#ifdef _WIN32
  std::wstring buf(32768, L'\0');
  const DWORD n = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
  buf.resize(n);
  return std::filesystem::path(buf);
#else
  return std::filesystem::current_path();
#endif
}

std::filesystem::path executable_dir() {
  return executable_path().parent_path();
}

struct SingleInstanceLock::Impl {
#ifdef _WIN32
  HANDLE mutex = nullptr;
#endif
};

SingleInstanceLock::SingleInstanceLock() : impl_(std::make_unique<Impl>()) {}
SingleInstanceLock::~SingleInstanceLock() { release(); }

Result<bool> SingleInstanceLock::try_acquire(const std::filesystem::path& lock_file) {
#ifdef _WIN32
  std::wstring sid_str = L"default";
  HANDLE tok = nullptr;
  if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &tok)) {
    DWORD len = 0;
    GetTokenInformation(tok, TokenUser, nullptr, 0, &len);
    std::vector<uint8_t> buf(len);
    if (GetTokenInformation(tok, TokenUser, buf.data(), len, &len)) {
      LPWSTR s = nullptr;
      if (ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(buf.data())->User.Sid, &s) && s) {
        sid_str = s;
        LocalFree(s);
      }
    }
    CloseHandle(tok);
  }
  // Hash normalized lock_file path so distinct --data-dir instances don't collide on one mutex.
  std::string norm = tx::to_lower_ascii(tx::path_to_utf8(lock_file.lexically_normal()));
  for (char& c : norm) {
    if (c == '/') c = '\\';
  }
  uint64_t h = 14695981039346656037ULL;
  for (unsigned char c : norm) {
    h ^= static_cast<uint64_t>(c);
    h *= 1099511628211ULL;
  }
  static constexpr wchar_t kHex[] = L"0123456789abcdef";
  std::wstring lock_hash(16, L'0');
  for (int i = 15; i >= 0; --i) {
    lock_hash[static_cast<size_t>(i)] = kHex[h & 0xFULL];
    h >>= 4;
  }
  const std::wstring name = L"Local\\TextherHelper-" + sid_str + L"-" + lock_hash;
  impl_->mutex = CreateMutexW(nullptr, FALSE, name.c_str());
  if (!impl_->mutex) return make_error("INTERNAL", "CreateMutexW failed");
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    CloseHandle(impl_->mutex);
    impl_->mutex = nullptr;
    return false;
  }
  return true;
#else
  return true;
#endif
}

void SingleInstanceLock::release() {
#ifdef _WIN32
  if (impl_ && impl_->mutex) {
    CloseHandle(impl_->mutex);
    impl_->mutex = nullptr;
  }
#endif
}

struct ParentWatcher::Impl {
  std::atomic<bool> stop_flag{false};
  std::jthread thread;
};

ParentWatcher::ParentWatcher() : impl_(std::make_unique<Impl>()) {}
ParentWatcher::~ParentWatcher() { stop(); }

void ParentWatcher::start(uint32_t parent_pid, std::function<void()> on_parent_exit) {
  stop();
  if (parent_pid == 0) return;
  impl_->stop_flag.store(false, std::memory_order_release);
  impl_->thread = std::jthread([this, parent_pid, cb = std::move(on_parent_exit)]() {
#ifdef _WIN32
    HANDLE proc = OpenProcess(SYNCHRONIZE, FALSE, static_cast<DWORD>(parent_pid));
    if (!proc) {
      if (!impl_->stop_flag.load(std::memory_order_acquire) && cb) cb();
      return;
    }
    while (!impl_->stop_flag.load(std::memory_order_acquire)) {
      const DWORD w = WaitForSingleObject(proc, 500);
      if (w == WAIT_OBJECT_0) {
        CloseHandle(proc);
        if (!impl_->stop_flag.load(std::memory_order_acquire) && cb) cb();
        return;
      }
    }
    CloseHandle(proc);
#else
    (void)parent_pid;
    (void)cb;
#endif
  });
}

void ParentWatcher::stop() {
  if (!impl_) return;
  impl_->stop_flag.store(true, std::memory_order_release);
  if (impl_->thread.joinable()) impl_->thread.join();
}

} // namespace tx::platform
