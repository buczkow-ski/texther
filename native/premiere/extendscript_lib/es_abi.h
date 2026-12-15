// spec: NATIVE_STACK §8.4 (Clean-room Adobe ExtendScript ExternalObject C ABI header)
#pragma once

#include <cstddef>
#include <cstdint>

#if defined(_WIN32)
#define TX_ES_API __declspec(dllexport)
#else
#define TX_ES_API __attribute__((visibility("default")))
#endif

extern "C" {

enum TxEsType : long {
  kTypeUndefined = 0,
  kTypeBool = 2,
  kTypeDouble = 3,
  kTypeString = 4,
  kTypeInteger = 123,
  kTypeUInteger = 124,
};

enum TxEsError : long {
  kESErrOK = 0,
  kESErrBadArgumentList = 8,
  kESErrNoMemory = 2,
  kESErrException = 29,
};

#pragma pack(push, 8)
struct TaggedData {
  union {
    long intval;
    double fltval;
    char* string;
    long hObject;
  } data;
  long type;
  long filler;
};
#pragma pack(pop)

// Pin TaggedData layout per platform (verified against Adobe JavaScript Tools Guide, risk R6)
static_assert(sizeof(TaggedData) == 16 || sizeof(TaggedData) == 24, "Unexpected TaggedData size");
static_assert(offsetof(TaggedData, data) == 0, "TaggedData.data must be at offset 0");

TX_ES_API long ESGetVersion(void);
TX_ES_API char* ESInitialize(TaggedData* argv, long argc);
TX_ES_API void ESTerminate(void);
TX_ES_API void ESFreeMem(void* p);

TX_ES_API long hashFile(TaggedData* argv, long argc, TaggedData* result);
TX_ES_API long fileSize(TaggedData* argv, long argc, TaggedData* result);
TX_ES_API long nowMicros(TaggedData* argv, long argc, TaggedData* result);
TX_ES_API long jsonQuote(TaggedData* argv, long argc, TaggedData* result);
TX_ES_API long version(TaggedData* argv, long argc, TaggedData* result);

} // extern "C"
