#include "tx/stt/word_assembler.hpp"

#include <cmath>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

namespace {

int g_failures = 0;

void expect(bool cond, const char* expr, int line) {
  if (!cond) {
    std::cerr << "FAIL line " << line << ": " << expr << "\n";
    ++g_failures;
  }
}

#define EXPECT(x) expect(static_cast<bool>(x), #x, __LINE__)

tx::stt::RawToken make_tok(int32_t id, std::string text, int64_t t0, int64_t t1, int64_t t_dtw = -1, float p = 0.9f) {
  tx::stt::RawToken t;
  t.id = id;
  t.text = std::move(text);
  t.t0 = t0;
  t.t1 = t1;
  t.t_dtw = t_dtw;
  t.p = p;
  t.is_special = false;
  return t;
}

void test_polish_utf8_split_tokens() {
  // Split Polish characters across byte-BPE tokens:
  // " Cześć" -> " Cze", "\xC5", "\x9B", "\xC4", "\x87"
  // " żółć"  -> " ", "\xC5", "\xBC", "\xC3", "\xB3", "\xC5", "\x82", "\xC4", "\x87"
  tx::stt::RawSegment raw;
  raw.t0 = 0;
  raw.t1 = 200;
  raw.tokens = {
      make_tok(1, " Cze", 0, 30, 5),
      make_tok(2, "\xC5", 30, 40, 32),
      make_tok(3, "\x9B", 40, 50, 42),
      make_tok(4, "\xC4", 50, 60, 52),
      make_tok(5, "\x87", 60, 70, 62),
      make_tok(6, " ", 80, 90, 82),
      make_tok(7, "\xC5", 90, 100, 92),
      make_tok(8, "\xBC", 100, 110, 102),
      make_tok(9, "\xC3\xB3", 110, 130, 112),
      make_tok(10, "\xC5", 130, 140, 132),
      make_tok(11, "\x82", 140, 150, 142),
      make_tok(12, "\xC4\x87", 150, 180, 152),
  };

  tx::stt::AssembleOptions opts;
  opts.language = "pl";
  opts.use_dtw = true;
  auto seg = tx::stt::assemble_segment(raw, 0, opts);
  EXPECT(seg.words.size() == 2);
  if (seg.words.size() == 2) {
    EXPECT(seg.words[0].text == "Cze\xC5\x9B\xC4\x87");
    EXPECT(seg.words[1].text == "\xC5\xBC\xC3\xB3\xC5\x82\xC4\x87");
  }
  EXPECT(seg.text == "Cze\xC5\x9B\xC4\x87 \xC5\xBC\xC3\xB3\xC5\x82\xC4\x87");
}

void test_corrupt_utf8_byte_recovery() {
  // Lone invalid lead byte 0xC4 followed by ASCII space and valid Polish words must NOT poison remainder.
  tx::stt::RawSegment raw;
  raw.t0 = 0;
  raw.t1 = 200;
  raw.tokens = {
      make_tok(1, " Ala", 0, 30, 5),
      make_tok(2, "\xC4", 30, 35, 32),      // corrupt lone lead byte
      make_tok(3, " ma", 40, 70, 45),
      make_tok(4, "\x80", 70, 75, 72),      // stray continuation byte
      make_tok(5, " kota", 80, 120, 85),
      make_tok(6, "\xFF", 120, 125, 122),   // invalid 0xFF byte
      make_tok(7, " \xC5\x82\xC3\xB3" "d\xC5\xBA", 130, 180, 135), // " łódź"
  };

  tx::stt::AssembleOptions opts;
  opts.language = "pl";
  opts.use_dtw = true;
  auto seg = tx::stt::assemble_segment(raw, 0, opts);
  EXPECT(seg.words.size() == 4);
  if (seg.words.size() == 4) {
    EXPECT(seg.words[0].text == "Ala");
    EXPECT(seg.words[1].text == "ma");
    EXPECT(seg.words[2].text == "kota");
    EXPECT(seg.words[3].text == "\xC5\x82\xC3\xB3" "d\xC5\xBA");
  }
}

void test_dtw_end_time_no_20ms_collapse() {
  // When last_t1_sec <= first_dtw_sec, word end should use next word's DTW / seg_t1 instead of collapsing to 20ms.
  tx::stt::RawSegment raw;
  raw.t0 = 0;
  raw.t1 = 250; // 2.50s
  raw.tokens = {
      // Word 0: DTW at 1.00s, but raw t1 is 0.80s (< DTW start!)
      make_tok(1, " hello", 50, 80, 100),
      // Word 1: DTW at 1.65s, raw t1 is 2.40s
      make_tok(2, " world", 150, 240, 165),
  };

  tx::stt::AssembleOptions opts;
  opts.language = "en";
  opts.use_dtw = true;
  auto seg = tx::stt::assemble_segment(raw, 0, opts);
  EXPECT(seg.words.size() == 2);
  if (seg.words.size() == 2) {
    EXPECT(std::abs(seg.words[0].start_sec - 1.00) < 1e-6);
    EXPECT(std::abs(seg.words[0].end_sec - 1.65) < 1e-6);
    EXPECT(std::abs(seg.words[1].start_sec - 1.65) < 1e-6);
    EXPECT(std::abs(seg.words[1].end_sec - 2.40) < 1e-6);
  }
}

void test_space_preceded_ascii_quote() {
  // He said "hi" -> space-preceded '"' attaches to following word, closing '"' attaches to preceding word.
  tx::stt::RawSegment raw;
  raw.t0 = 0;
  raw.t1 = 200;
  raw.tokens = {
      make_tok(1, "He", 0, 30, 5),
      make_tok(2, " said", 30, 70, 35),
      make_tok(3, " \"", 75, 80, 75),
      make_tok(4, "hi", 80, 120, 82),
      make_tok(5, "\"", 120, 130, 122),
  };

  tx::stt::AssembleOptions opts;
  opts.language = "en";
  opts.use_dtw = true;
  auto seg = tx::stt::assemble_segment(raw, 0, opts);
  EXPECT(seg.words.size() == 3);
  if (seg.words.size() == 3) {
    EXPECT(seg.words[0].text == "He");
    EXPECT(seg.words[1].text == "said");
    EXPECT(seg.words[2].text == "\"hi\"");
  }
  EXPECT(seg.text == "He said \"hi\"");
}

void test_span_clamp_and_cross_segment_monotonicity() {
  tx::stt::RawSegment s0;
  s0.t0 = 0;
  s0.t1 = 200;
  s0.tokens = {make_tok(1, " first", 0, 180, 10)};

  tx::stt::RawSegment s1;
  s1.t0 = 150;
  s1.t1 = 350; // exceeds span max_local_sec = 2.50s
  s1.tokens = {make_tok(2, " second", 150, 350, 160)};

  double prev_end = -1.0;
  tx::stt::AssembleOptions opts;
  opts.language = "en";
  opts.use_dtw = true;
  opts.timeline_offset_sec = 10.0;
  opts.max_local_sec = 2.50;
  opts.prev_end_sec = &prev_end;

  std::vector<tx::stt::RawSegment> raws = {s0, s1};
  auto segs = tx::stt::assemble_segments(raws, opts);
  EXPECT(segs.size() == 2);
  if (segs.size() == 2) {
    // Segment 1 must start >= Segment 0 end (monotonic across segments)
    EXPECT(segs[1].start_sec >= segs[0].end_sec - 1e-9);
    // Segment 1 end must be clamped to timeline_offset + max_local_sec = 12.50s
    EXPECT(segs[1].end_sec <= 12.50 + 1e-9);
  }
}

} // namespace

int main() {
  test_polish_utf8_split_tokens();
  test_corrupt_utf8_byte_recovery();
  test_dtw_end_time_no_20ms_collapse();
  test_space_preceded_ascii_quote();
  test_span_clamp_and_cross_segment_monotonicity();
  if (g_failures > 0) {
    std::cerr << g_failures << " assertion(s) failed\n";
    return EXIT_FAILURE;
  }
  std::cout << "test_word_assembler: PASS\n";
  return EXIT_SUCCESS;
}
