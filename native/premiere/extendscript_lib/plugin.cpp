// spec: NATIVE_STACK §8.4 (TX_ExtendScriptLib ExternalObject — nothing throws across C ABI)
#include "es_abi.h"

#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>

#include "tx/base/crypto.hpp"
#include "tx/base/json.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"

namespace {

char* dup_cstr(std::string_view s) {
  char* p = static_cast<char*>(std::malloc(s.size() + 1));
  if (!p) return nullptr;
  std::memcpy(p, s.data(), s.size());
  p[s.size()] = '\0';
  return p;
}

} // namespace

extern "C" {

TX_ES_API long ESGetVersion(void) {
  return 0x00010000L;
}

TX_ES_API char* ESInitialize(TaggedData* /*argv*/, long /*argc*/) {
  return dup_cstr("hashFile_si,fileSize_s,nowMicros,jsonQuote_s,version");
}

TX_ES_API void ESTerminate(void) {}

TX_ES_API void ESFreeMem(void* p) {
  std::free(p);
}

TX_ES_API long hashFile(TaggedData* argv, long argc, TaggedData* result) {
  try {
    if (!argv || argc < 1 || !result || argv[0].type != kTypeString || !argv[0].data.string) {
      return kESErrBadArgumentList;
    }
    const auto path = tx::path_from_utf8(argv[0].data.string);
    uint64_t max_bytes = 0;
    if (argc >= 2) {
      if (argv[1].type == kTypeInteger || argv[1].type == kTypeUInteger) {
        max_bytes = argv[1].data.intval > 0 ? static_cast<uint64_t>(argv[1].data.intval) : 0;
      } else if (argv[1].type == kTypeDouble && argv[1].data.fltval > 0.0) {
        max_bytes = static_cast<uint64_t>(argv[1].data.fltval);
      }
    }

    std::ifstream f(path, std::ios::binary);
    if (!f.is_open()) return kESErrException;

    tx::crypto::Sha1 hasher;
    uint8_t buf[65536];
    uint64_t total = 0;
    while (f) {
      size_t ask = sizeof(buf);
      if (max_bytes > 0) {
        if (total >= max_bytes) break;
        ask = static_cast<size_t>(std::min<uint64_t>(ask, max_bytes - total));
      }
      f.read(reinterpret_cast<char*>(buf), static_cast<std::streamsize>(ask));
      const auto got = static_cast<size_t>(f.gcount());
      if (got == 0) break;
      hasher.update(std::span<const uint8_t>(buf, got));
      total += got;
    }
    const auto digest = hasher.finalize();
    const std::string hex = tx::crypto::to_hex(digest);
    result->type = kTypeString;
    result->data.string = dup_cstr(hex);
    return result->data.string ? kESErrOK : kESErrNoMemory;
  } catch (...) {
    return kESErrException;
  }
}

TX_ES_API long fileSize(TaggedData* argv, long argc, TaggedData* result) {
  try {
    if (!argv || argc < 1 || !result || argv[0].type != kTypeString || !argv[0].data.string) {
      return kESErrBadArgumentList;
    }
    std::error_code ec;
    const auto sz = std::filesystem::file_size(tx::path_from_utf8(argv[0].data.string), ec);
    if (ec) return kESErrException;
    result->type = kTypeDouble;
    result->data.fltval = static_cast<double>(sz);
    return kESErrOK;
  } catch (...) {
    return kESErrException;
  }
}

TX_ES_API long nowMicros(TaggedData* /*argv*/, long /*argc*/, TaggedData* result) {
  try {
    if (!result) return kESErrBadArgumentList;
    result->type = kTypeDouble;
    result->data.fltval = static_cast<double>(tx::monotonic_us());
    return kESErrOK;
  } catch (...) {
    return kESErrException;
  }
}

TX_ES_API long jsonQuote(TaggedData* argv, long argc, TaggedData* result) {
  try {
    if (!argv || argc < 1 || !result || argv[0].type != kTypeString || !argv[0].data.string) {
      return kESErrBadArgumentList;
    }
    const std::string quoted = tx::json::escape_string(argv[0].data.string);
    result->type = kTypeString;
    result->data.string = dup_cstr(quoted);
    return result->data.string ? kESErrOK : kESErrNoMemory;
  } catch (...) {
    return kESErrException;
  }
}

TX_ES_API long version(TaggedData* /*argv*/, long /*argc*/, TaggedData* result) {
  try {
    if (!result) return kESErrBadArgumentList;
    result->type = kTypeString;
#ifdef TEXTHER_VERSION
    result->data.string = dup_cstr(TEXTHER_VERSION);
#else
    result->data.string = dup_cstr("0.1.0");
#endif
    return result->data.string ? kESErrOK : kESErrNoMemory;
  } catch (...) {
    return kESErrException;
  }
}

} // extern "C"
