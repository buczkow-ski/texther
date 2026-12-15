// spec: NATIVE_STACK §1, §9.3
#pragma once

#include <atomic>
#include <memory>

namespace tx {

class CancelToken {
public:
  CancelToken() : flag_(std::make_shared<std::atomic<bool>>(false)) {}

  void cancel() const noexcept {
    if (flag_) flag_->store(true, std::memory_order_release);
  }

  [[nodiscard]] bool requested() const noexcept {
    return flag_ && flag_->load(std::memory_order_acquire);
  }

  void reset() const noexcept {
    if (flag_) flag_->store(false, std::memory_order_release);
  }

private:
  std::shared_ptr<std::atomic<bool>> flag_;
};

} // namespace tx
