// spec: NATIVE_STACK §7, ARCHITECTURE §4.1 (macOS kqueue EVFILT_PROC NOTE_EXIT, flock, hw.physicalcpu)
#include "tx/platform/process.hpp"

#include <atomic>
#include <fcntl.h>
#include <mach-o/dyld.h>
#include <sys/event.h>
#include <sys/file.h>
#include <sys/sysctl.h>
#include <thread>
#include <unistd.h>
#include <vector>

#include "tx/base/fs.hpp"

namespace tx::platform {

uint32_t current_pid() {
  return static_cast<uint32_t>(::getpid());
}

int physical_core_count() {
  int cores = 0;
  size_t sz = sizeof(cores);
  if (::sysctlbyname("hw.physicalcpu", &cores, &sz, nullptr, 0) == 0 && cores > 0) {
    return cores;
  }
  return static_cast<int>(std::max(1u, std::thread::hardware_concurrency()));
}

std::filesystem::path executable_path() {
  uint32_t sz = 0;
  _NSGetExecutablePath(nullptr, &sz);
  std::vector<char> buf(sz + 1, '\0');
  if (_NSGetExecutablePath(buf.data(), &sz) == 0) {
    std::error_code ec;
    auto canon = std::filesystem::weakly_canonical(buf.data(), ec);
    return ec ? std::filesystem::path(buf.data()) : canon;
  }
  return std::filesystem::current_path();
}

std::filesystem::path executable_dir() {
  return executable_path().parent_path();
}

struct SingleInstanceLock::Impl {
  int fd = -1;
};

SingleInstanceLock::SingleInstanceLock() : impl_(std::make_unique<Impl>()) {}
SingleInstanceLock::~SingleInstanceLock() { release(); }

Result<bool> SingleInstanceLock::try_acquire(const std::filesystem::path& lock_file) {
  auto d = tx::fs::ensure_dir(lock_file.parent_path(), true);
  if (!d) return d.error();
  impl_->fd = ::open(lock_file.c_str(), O_CREAT | O_RDWR, 0600);
  if (impl_->fd < 0) return make_error("INTERNAL", "open() failed for lock file");
  if (::flock(impl_->fd, LOCK_EX | LOCK_NB) != 0) {
    ::close(impl_->fd);
    impl_->fd = -1;
    return false;
  }
  return true;
}

void SingleInstanceLock::release() {
  if (impl_ && impl_->fd >= 0) {
    ::flock(impl_->fd, LOCK_UN);
    ::close(impl_->fd);
    impl_->fd = -1;
  }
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
    const int kq = ::kqueue();
    if (kq < 0) return;
    struct kevent ev{};
    EV_SET(&ev, parent_pid, EVFILT_PROC, EV_ADD | EV_ONESHOT, NOTE_EXIT, 0, nullptr);
    if (::kevent(kq, &ev, 1, nullptr, 0, nullptr) < 0) {
      ::close(kq);
      if (!impl_->stop_flag.load(std::memory_order_acquire) && cb) cb();
      return;
    }
    while (!impl_->stop_flag.load(std::memory_order_acquire)) {
      struct kevent out{};
      struct timespec ts{0, 500 * 1000 * 1000};
      const int n = ::kevent(kq, nullptr, 0, &out, 1, &ts);
      if (n > 0) {
        ::close(kq);
        if (!impl_->stop_flag.load(std::memory_order_acquire) && cb) cb();
        return;
      }
    }
    ::close(kq);
  });
}

void ParentWatcher::stop() {
  if (!impl_) return;
  impl_->stop_flag.store(true, std::memory_order_release);
  if (impl_->thread.joinable()) impl_->thread.join();
}

} // namespace tx::platform
