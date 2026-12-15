// spec: NATIVE_STACK §7 (HKCU\Software\Classes\texther protocol registration)
#include "tx/platform/uri_scheme.hpp"

#include <string>

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx::platform {

Result<bool> register_uri_scheme(const std::filesystem::path& exe_path) {
#ifdef _WIN32
  auto set_str = [](HKEY root, const std::wstring& subkey, const wchar_t* name, const std::wstring& val) -> bool {
    HKEY key = nullptr;
    if (RegCreateKeyExW(root, subkey.c_str(), 0, nullptr, 0, KEY_WRITE, nullptr, &key, nullptr) != ERROR_SUCCESS) {
      return false;
    }
    const LONG r = RegSetValueExW(
        key, name, 0, REG_SZ,
        reinterpret_cast<const BYTE*>(val.c_str()),
        static_cast<DWORD>((val.size() + 1) * sizeof(wchar_t)));
    RegCloseKey(key);
    return r == ERROR_SUCCESS;
  };

  const std::wstring exe = exe_path.wstring();
  const std::wstring base = L"Software\\Classes\\texther";
  const bool ok1 = set_str(HKEY_CURRENT_USER, base, nullptr, L"URL:Texther Protocol");
  const bool ok2 = set_str(HKEY_CURRENT_USER, base, L"URL Protocol", L"");
  const bool ok3 = set_str(HKEY_CURRENT_USER, base + L"\\DefaultIcon", nullptr, exe + L",0");
  const bool ok4 = set_str(HKEY_CURRENT_USER, base + L"\\shell\\open\\command", nullptr, L"\"" + exe + L"\" uri \"%1\"");
  if (!ok1 || !ok2 || !ok3 || !ok4) {
    return make_error("INTERNAL", "Failed writing HKCU texther:// URI scheme keys");
  }
  return true;
#else
  (void)exe_path;
  return false;
#endif
}

} // namespace tx::platform
