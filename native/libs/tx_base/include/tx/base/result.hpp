// spec: NATIVE_STACK §1, ARCHITECTURE §4.3
#pragma once

#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>

namespace tx {

struct Error {
  std::string code;
  std::string message;
  std::string detail;

  Error() = default;
  Error(std::string c, std::string m, std::string d = {})
      : code(std::move(c)), message(std::move(m)), detail(std::move(d)) {}
};

template <typename T>
class Result {
public:
  Result(T value) : storage_(std::move(value)) {}
  Result(Error err) : storage_(std::move(err)) {}

  [[nodiscard]] bool ok() const noexcept { return std::holds_alternative<T>(storage_); }
  explicit operator bool() const noexcept { return ok(); }

  [[nodiscard]] T& value() & {
    if (!ok()) throw std::logic_error("Result holds error: " + error().message);
    return std::get<T>(storage_);
  }
  [[nodiscard]] const T& value() const& {
    if (!ok()) throw std::logic_error("Result holds error: " + error().message);
    return std::get<T>(storage_);
  }
  [[nodiscard]] T&& value() && {
    if (!ok()) throw std::logic_error("Result holds error: " + error().message);
    return std::get<T>(std::move(storage_));
  }

  [[nodiscard]] const Error& error() const& {
    if (ok()) throw std::logic_error("Result holds value");
    return std::get<Error>(storage_);
  }
  [[nodiscard]] Error&& error() && {
    if (ok()) throw std::logic_error("Result holds value");
    return std::get<Error>(std::move(storage_));
  }

  T value_or(T fallback) const {
    return ok() ? std::get<T>(storage_) : std::move(fallback);
  }

private:
  std::variant<T, Error> storage_;
};

template <>
class Result<void> {
public:
  Result() = default;
  Result(Error err) : err_(std::move(err)) {}

  [[nodiscard]] bool ok() const noexcept { return !err_.has_value(); }
  explicit operator bool() const noexcept { return ok(); }

  [[nodiscard]] const Error& error() const& {
    if (ok()) throw std::logic_error("Result<void> holds ok");
    return *err_;
  }
  [[nodiscard]] Error&& error() && {
    if (ok()) throw std::logic_error("Result<void> holds ok");
    return std::move(*err_);
  }

private:
  std::optional<Error> err_;
};

inline Result<void> ok() { return Result<void>{}; }

template <typename T>
Result<std::decay_t<T>> ok(T&& value) {
  return Result<std::decay_t<T>>(std::forward<T>(value));
}

inline Error make_error(std::string code, std::string message, std::string detail = {}) {
  return Error(std::move(code), std::move(message), std::move(detail));
}

} // namespace tx
