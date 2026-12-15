// spec: NATIVE_STACK §2, §7, ARCHITECTURE §4.2, §6
#include "tx/base/fs.hpp"

#include <cstdio>
#include <fstream>
#include <thread>

#include "tx/base/crypto.hpp"
#include "tx/base/strings.hpp"

#ifdef _WIN32
#include <windows.h>
#include <aclapi.h>
#include <io.h>
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace tx::fs {

Result<std::vector<uint8_t>> read_bytes(const std::filesystem::path& path) {
  std::ifstream f(path, std::ios::binary | std::ios::ate);
  if (!f.is_open()) {
    return make_error("NOT_FOUND", "Failed to open file for reading", path_to_utf8(path));
  }
  const auto sz = f.tellg();
  if (sz < 0) return make_error("INTERNAL", "Failed to determine file size");
  f.seekg(0, std::ios::beg);
  std::vector<uint8_t> out(static_cast<size_t>(sz));
  if (sz > 0 && !f.read(reinterpret_cast<char*>(out.data()), sz)) {
    return make_error("INTERNAL", "Failed to read file bytes");
  }
  return out;
}

Result<std::string> read_text(const std::filesystem::path& path) {
  auto b = read_bytes(path);
  if (!b) return b.error();
  return std::string(reinterpret_cast<const char*>(b.value().data()), b.value().size());
}

Result<void> set_owner_only(const std::filesystem::path& path, bool is_dir) {
#ifdef _WIN32
  (void)is_dir;
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    return make_error("INTERNAL", "OpenProcessToken failed");
  }
  DWORD len = 0;
  GetTokenInformation(token, TokenUser, nullptr, 0, &len);
  std::vector<uint8_t> buf(len);
  if (!GetTokenInformation(token, TokenUser, buf.data(), len, &len)) {
    CloseHandle(token);
    return make_error("INTERNAL", "GetTokenInformation failed");
  }
  CloseHandle(token);
  auto* user = reinterpret_cast<TOKEN_USER*>(buf.data());

  EXPLICIT_ACCESSW ea{};
  ea.grfAccessPermissions = GENERIC_ALL;
  ea.grfAccessMode = SET_ACCESS;
  ea.grfInheritance = is_dir ? (SUB_CONTAINERS_AND_OBJECTS_INHERIT) : NO_INHERITANCE;
  ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
  ea.Trustee.TrusteeType = TRUSTEE_IS_USER;
  ea.Trustee.ptstrName = reinterpret_cast<LPWSTR>(user->User.Sid);

  PACL dacl = nullptr;
  if (SetEntriesInAclW(1, &ea, nullptr, &dacl) != ERROR_SUCCESS) {
    return make_error("INTERNAL", "SetEntriesInAclW failed");
  }
  std::wstring wpath = path.wstring();
  const DWORD res = SetNamedSecurityInfoW(
      wpath.data(),
      SE_FILE_OBJECT,
      DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
      nullptr,
      nullptr,
      dacl,
      nullptr);
  LocalFree(dacl);
  if (res != ERROR_SUCCESS) {
    return make_error("INTERNAL", "SetNamedSecurityInfoW failed");
  }
  return ok();
#else
  const mode_t mode = is_dir ? 0700 : 0600;
  if (::chmod(path.c_str(), mode) != 0) {
    return make_error("INTERNAL", "chmod failed");
  }
  return ok();
#endif
}

Result<bool> is_owner_only(const std::filesystem::path& path) {
#ifdef _WIN32
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    return make_error("INTERNAL", "OpenProcessToken failed");
  }
  DWORD len = 0;
  GetTokenInformation(token, TokenUser, nullptr, 0, &len);
  std::vector<uint8_t> buf(len);
  if (!GetTokenInformation(token, TokenUser, buf.data(), len, &len)) {
    CloseHandle(token);
    return make_error("INTERNAL", "GetTokenInformation failed");
  }
  CloseHandle(token);
  PSID current_sid = reinterpret_cast<TOKEN_USER*>(buf.data())->User.Sid;

  PSID owner_sid = nullptr;
  PACL dacl = nullptr;
  PSECURITY_DESCRIPTOR sd = nullptr;
  if (GetNamedSecurityInfoW(
          path.c_str(), SE_FILE_OBJECT,
          OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
          &owner_sid, nullptr, &dacl, nullptr, &sd) != ERROR_SUCCESS) {
    return make_error("INTERNAL", "GetNamedSecurityInfoW failed");
  }
  bool valid = owner_sid != nullptr && EqualSid(owner_sid, current_sid) != 0 && dacl != nullptr;
  if (valid) {
    ACL_SIZE_INFORMATION info{};
    if (!GetAclInformation(dacl, &info, sizeof(info), AclSizeInformation)) {
      valid = false;
    } else {
      for (DWORD i = 0; i < info.AceCount; ++i) {
        LPVOID ace = nullptr;
        if (!GetAce(dacl, i, &ace) || ace == nullptr) {
          valid = false;
          break;
        }
        auto* header = static_cast<ACE_HEADER*>(ace);
        if (header->AceType == ACCESS_ALLOWED_ACE_TYPE) {
          auto* allowed = static_cast<ACCESS_ALLOWED_ACE*>(ace);
          PSID ace_sid = reinterpret_cast<PSID>(&allowed->SidStart);
          if (!EqualSid(ace_sid, current_sid)) {
            valid = false;
            break;
          }
        } else if (header->AceType != ACCESS_DENIED_ACE_TYPE) {
          // Reject unknown/callback/object allow ACEs conservatively (M6)
          valid = false;
          break;
        }
      }
    }
  }
  if (sd) LocalFree(sd);
  return valid;
#else
  struct stat st{};
  if (::stat(path.c_str(), &st) != 0) {
    return make_error("NOT_FOUND", "stat failed");
  }
  if (st.st_uid != ::geteuid()) return false;
  if ((st.st_mode & (S_IRWXG | S_IRWXO)) != 0) return false;
  return true;
#endif
}

Result<void> ensure_dir(const std::filesystem::path& dir, bool owner_only) {
  std::error_code ec;
  std::filesystem::create_directories(dir, ec);
  if (ec) {
    return make_error("INTERNAL", "Failed to create directory: " + ec.message());
  }
  if (owner_only) {
    auto p = set_owner_only(dir, true);
    if (!p) return p;
  }
  return ok();
}

Result<void> write_atomic(const std::filesystem::path& path,
                          std::span<const uint8_t> data,
                          bool owner_only) {
  if (path.has_parent_path()) {
    auto d = ensure_dir(path.parent_path(), false);
    if (!d) return d;
  }
  auto suffix = crypto::random_hex(6);
  const std::string tmp_name = path_to_utf8(path.filename()) + ".tmp-" + (suffix ? suffix.value() : "0");
  const auto tmp_path = path.parent_path() / path_from_utf8(tmp_name);

#ifdef _WIN32
  HANDLE h = CreateFileW(tmp_path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) {
    return make_error("INTERNAL", "CreateFileW failed for atomic write");
  }
  DWORD written = 0;
  if (!data.empty()) {
    if (!WriteFile(h, data.data(), static_cast<DWORD>(data.size()), &written, nullptr) ||
        written != static_cast<DWORD>(data.size())) {
      CloseHandle(h);
      DeleteFileW(tmp_path.c_str());
      return make_error("INTERNAL", "WriteFile failed");
    }
  }
  FlushFileBuffers(h);
  CloseHandle(h);
  if (owner_only) {
    auto p = set_owner_only(tmp_path, false);
    if (!p) {
      DeleteFileW(tmp_path.c_str());
      return p;
    }
  }
  bool moved = false;
  for (int attempt = 0; attempt < 5; ++attempt) {
    if (MoveFileExW(tmp_path.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
      moved = true;
      break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  if (!moved) {
    DeleteFileW(tmp_path.c_str());
    return make_error("INTERNAL", "MoveFileExW failed during atomic write");
  }
#else
  const int fd = ::open(tmp_path.c_str(), O_WRONLY | O_CREAT | O_TRUNC, owner_only ? 0600 : 0644);
  if (fd < 0) return make_error("INTERNAL", "open() failed for atomic write");
  size_t off = 0;
  while (off < data.size()) {
    const ssize_t n = ::write(fd, data.data() + off, data.size() - off);
    if (n <= 0) {
      ::close(fd);
      ::unlink(tmp_path.c_str());
      return make_error("INTERNAL", "write() failed");
    }
    off += static_cast<size_t>(n);
  }
  ::fsync(fd);
  ::close(fd);
  if (owner_only) ::chmod(tmp_path.c_str(), 0600);
  if (::rename(tmp_path.c_str(), path.c_str()) != 0) {
    ::unlink(tmp_path.c_str());
    return make_error("INTERNAL", "rename() failed during atomic write");
  }
#endif
  return ok();
}

Result<void> write_text_atomic(const std::filesystem::path& path,
                               std::string_view text,
                               bool owner_only) {
  return write_atomic(
      path,
      std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(text.data()), text.size()),
      owner_only);
}

Result<std::filesystem::path> validate_payload_path(std::string_view raw_path, bool allow_unc) {
  if (raw_path.empty()) return make_error("BAD_REQUEST", "Path must not be empty");
  if (starts_with(raw_path, R"(\\?\)") || starts_with(raw_path, R"(\\.\)")) {
    return make_error("FORBIDDEN", "Device paths are not allowed");
  }
  if (!allow_unc && (starts_with(raw_path, R"(\\)") || starts_with(raw_path, "//"))) {
    return make_error("FORBIDDEN", "UNC paths are not allowed");
  }
  auto p = path_from_utf8(raw_path);
  if (!p.is_absolute()) {
    return make_error("BAD_REQUEST", "Path must be absolute");
  }
  return p.lexically_normal();
}

Result<std::string> sha256_file(const std::filesystem::path& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f.is_open()) {
    return make_error("NOT_FOUND", "Failed to open file for hashing");
  }
  crypto::Sha256 hasher;
  uint8_t buf[65536];
  while (f) {
    f.read(reinterpret_cast<char*>(buf), sizeof(buf));
    const auto got = f.gcount();
    if (got > 0) hasher.update(std::span<const uint8_t>(buf, static_cast<size_t>(got)));
  }
  auto digest = hasher.finalize();
  return crypto::to_hex(digest);
}

} // namespace tx::fs
