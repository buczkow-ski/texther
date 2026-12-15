// spec: NATIVE_STACK §7, ARCHITECTURE §4.4 (Windows DirectWrite system font collection)
#include "tx/platform/fonts.hpp"

#include <algorithm>
#include <set>

#include "tx/base/strings.hpp"

#ifdef _WIN32
#include <windows.h>
#include <dwrite.h>
#endif

namespace tx::platform {

std::vector<FontFamily> list_system_fonts() {
  std::vector<FontFamily> out;
#ifdef _WIN32
  IDWriteFactory* factory = nullptr;
  if (FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                                 reinterpret_cast<IUnknown**>(&factory))) || !factory) {
    return out;
  }

  IDWriteFontCollection* coll = nullptr;
  if (SUCCEEDED(factory->GetSystemFontCollection(&coll, FALSE)) && coll) {
    wchar_t locale[LOCALE_NAME_MAX_LENGTH]{};
    GetUserDefaultLocaleName(locale, LOCALE_NAME_MAX_LENGTH);

    const UINT32 count = coll->GetFontFamilyCount();
    out.reserve(count);
    for (UINT32 i = 0; i < count; ++i) {
      IDWriteFontFamily* fam = nullptr;
      if (FAILED(coll->GetFontFamily(i, &fam)) || !fam) continue;

      IDWriteLocalizedStrings* names = nullptr;
      std::string fam_name;
      if (SUCCEEDED(fam->GetFamilyNames(&names)) && names) {
        UINT32 idx = 0;
        BOOL exists = FALSE;
        if (locale[0] != L'\0') names->FindLocaleName(locale, &idx, &exists);
        if (!exists) names->FindLocaleName(L"en-us", &idx, &exists);
        if (!exists) idx = 0;
        UINT32 len = 0;
        if (SUCCEEDED(names->GetStringLength(idx, &len)) && len > 0) {
          std::wstring buf(len + 1, L'\0');
          if (SUCCEEDED(names->GetString(idx, buf.data(), len + 1))) {
            buf.resize(len);
            fam_name = tx::from_wide(buf);
          }
        }
        names->Release();
      }

      std::set<std::string> style_set;
      const UINT32 fcount = fam->GetFontCount();
      for (UINT32 j = 0; j < fcount; ++j) {
        IDWriteFont* font = nullptr;
        if (SUCCEEDED(fam->GetFont(j, &font)) && font) {
          IDWriteLocalizedStrings* snames = nullptr;
          if (SUCCEEDED(font->GetFaceNames(&snames)) && snames) {
            UINT32 sidx = 0;
            BOOL sexists = FALSE;
            snames->FindLocaleName(L"en-us", &sidx, &sexists);
            if (!sexists) sidx = 0;
            UINT32 slen = 0;
            if (SUCCEEDED(snames->GetStringLength(sidx, &slen)) && slen > 0) {
              std::wstring sbuf(slen + 1, L'\0');
              if (SUCCEEDED(snames->GetString(sidx, sbuf.data(), slen + 1))) {
                sbuf.resize(slen);
                style_set.insert(tx::from_wide(sbuf));
              }
            }
            snames->Release();
          }
          font->Release();
        }
      }

      fam->Release();
      if (!fam_name.empty()) {
        FontFamily ff;
        ff.family = std::move(fam_name);
        ff.styles.assign(style_set.begin(), style_set.end());
        out.push_back(std::move(ff));
      }
    }
    coll->Release();
  }
  factory->Release();

  std::sort(out.begin(), out.end(), [](const FontFamily& a, const FontFamily& b) { return a.family < b.family; });
#endif
  return out;
}

} // namespace tx::platform
