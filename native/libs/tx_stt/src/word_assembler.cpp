// spec: NATIVE_STACK §4.3, §10 (Word assembly with UTF-8 multi-byte buffering incl. Polish)
#include "tx/stt/word_assembler.hpp"

#include <algorithm>
#include <cmath>

#include "tx/base/strings.hpp"

namespace tx::stt {

namespace {

bool is_opening_punct(uint32_t cp) {
  switch (cp) {
    case '(':
    case '[':
    case '{':
    case 0x201E: // „ Polish opening quote
    case 0x201C: // “
    case 0x2018: // ‘
    case 0x00AB: // «
    case 0x300C: // 「
    case 0x300E: // 『
    case 0xFF08: // （
      return true;
    default:
      return false;
  }
}

bool is_punctuation_cp(uint32_t cp) {
  if ((cp >= 0x21 && cp <= 0x2F) || (cp >= 0x3A && cp <= 0x40) ||
      (cp >= 0x5B && cp <= 0x60) || (cp >= 0x7B && cp <= 0x7E)) {
    return true;
  }
  if ((cp >= 0x2000 && cp <= 0x206F) || // General Punctuation (incl. „ ” — – …)
      (cp >= 0x3000 && cp <= 0x303F) || // CJK Punctuation
      (cp >= 0xFF01 && cp <= 0xFF0F) || (cp >= 0xFF1A && cp <= 0xFF20)) {
    return true;
  }
  if (cp == 0x00AB || cp == 0x00BB || cp == 0x00A1 || cp == 0x00BF) return true;
  return false;
}

bool is_pure_punctuation(std::string_view s) {
  if (s.empty()) return false;
  size_t pos = 0;
  uint32_t cp = 0;
  bool any = false;
  while (pos < s.size()) {
    if (!tx::decode_utf8_char(s, pos, cp)) return false;
    if (cp == ' ' || cp == '\t') continue;
    any = true;
    if (!is_punctuation_cp(cp)) return false;
  }
  return any;
}

bool starts_with_opening_punct(std::string_view s) {
  size_t pos = 0;
  uint32_t cp = 0;
  while (pos < s.size()) {
    if (!tx::decode_utf8_char(s, pos, cp)) return false;
    if (cp == ' ' || cp == '\t') continue;
    return is_opening_punct(cp);
  }
  return false;
}

// Returns true if s[pos..] is a valid incomplete UTF-8 multi-byte prefix (1..3 bytes).
bool is_valid_incomplete_utf8_tail(std::string_view s, size_t pos) {
  const size_t rem = s.size() - pos;
  if (rem == 0 || rem >= 4) return false;
  const uint8_t b0 = static_cast<uint8_t>(s[pos]);
  size_t expected = 0;
  if (b0 >= 0xC2 && b0 <= 0xDF) {
    expected = 2;
  } else if (b0 >= 0xE0 && b0 <= 0xEF) {
    expected = 3;
  } else if (b0 >= 0xF0 && b0 <= 0xF4) {
    expected = 4;
  } else {
    return false;
  }
  if (rem >= expected) return false;
  for (size_t i = 1; i < rem; ++i) {
    const uint8_t bi = static_cast<uint8_t>(s[pos + i]);
    if ((bi & 0xC0) != 0x80) return false;
  }
  if (rem >= 2) {
    const uint8_t b1 = static_cast<uint8_t>(s[pos + 1]);
    if (b0 == 0xE0 && b1 < 0xA0) return false;
    if (b0 == 0xED && b1 >= 0xA0) return false;
    if (b0 == 0xF0 && b1 < 0x90) return false;
    if (b0 == 0xF4 && b1 >= 0x90) return false;
  }
  return true;
}

bool is_special_text(std::string_view t) {
  return t.size() >= 2 && t.front() == '[' && t.back() == ']';
}

struct PendingWord {
  std::string text;
  double start_sec = 0.0;
  double end_sec = 0.0;
  double first_dtw_sec = -1.0;
  double last_t1_sec = 0.0;
  double prob_sum = 0.0;
  int prob_count = 0;
};

} // namespace

bool is_no_space_language(std::string_view lang) {
  const std::string l = tx::to_lower_ascii(lang);
  return l == "zh" || l == "ja" || l == "th" || l == "lo" || l == "km" || l == "my" || l == "yue";
}

Segment assemble_segment(const RawSegment& raw, int segment_id, const AssembleOptions& opts) {
  Segment seg;
  seg.id = segment_id;
  const double seg_t0 = static_cast<double>(raw.t0) * 0.01;
  const double seg_t1 = static_cast<double>(raw.t1) * 0.01;
  const bool no_space = is_no_space_language(opts.language);

  // Step 1: Buffer byte-level BPE partial UTF-8 tokens into valid UTF-8 pieces
  struct Utf8Piece {
    std::string text;
    int64_t t0 = 0;
    int64_t t1 = 0;
    int64_t t_dtw = -1;
    float p = 1.0f;
  };
  std::vector<Utf8Piece> pieces;

  std::string utf8_buf;
  int64_t buf_t0 = 0;
  int64_t buf_t1 = 0;
  int64_t buf_dtw = -1;
  double buf_p_sum = 0.0;
  int buf_p_count = 0;

  for (const auto& tok : raw.tokens) {
    if (tok.is_special || tok.text.empty() || is_special_text(tok.text)) continue;
    if (utf8_buf.empty()) {
      buf_t0 = tok.t0;
      buf_dtw = tok.t_dtw;
    }
    utf8_buf += tok.text;
    buf_t1 = tok.t1;
    if (buf_dtw < 0 && tok.t_dtw >= 0) buf_dtw = tok.t_dtw;
    buf_p_sum += static_cast<double>(tok.p);
    buf_p_count += 1;

    // Incrementally emit valid UTF-8 prefix codepoints, keeping only a valid incomplete
    // multi-byte trailing sequence (1-3 bytes) and skipping definitively invalid bytes.
    std::string valid_prefix;
    std::string remaining_tail;
    size_t pos = 0;
    while (pos < utf8_buf.size()) {
      size_t next_pos = pos;
      uint32_t cp = 0;
      if (tx::decode_utf8_char(utf8_buf, next_pos, cp)) {
        valid_prefix.append(utf8_buf.data() + pos, next_pos - pos);
        pos = next_pos;
      } else if (is_valid_incomplete_utf8_tail(utf8_buf, pos)) {
        remaining_tail = utf8_buf.substr(pos);
        break;
      } else {
        // Definitively invalid lead or continuation byte: skip it without poisoning remainder.
        ++pos;
      }
    }

    if (!valid_prefix.empty()) {
      Utf8Piece piece;
      piece.text = std::move(valid_prefix);
      piece.t0 = buf_t0;
      piece.t1 = buf_t1;
      piece.t_dtw = buf_dtw;
      piece.p = static_cast<float>(buf_p_sum / static_cast<double>(std::max(1, buf_p_count)));
      pieces.push_back(std::move(piece));
      utf8_buf = std::move(remaining_tail);
      if (utf8_buf.empty()) {
        buf_dtw = -1;
        buf_p_sum = 0.0;
        buf_p_count = 0;
      } else {
        buf_t0 = tok.t0;
        buf_dtw = tok.t_dtw;
        buf_p_sum = static_cast<double>(tok.p);
        buf_p_count = 1;
      }
    } else {
      utf8_buf = std::move(remaining_tail);
      if (utf8_buf.empty()) {
        buf_dtw = -1;
        buf_p_sum = 0.0;
        buf_p_count = 0;
      }
    }
  }
  // Drop incomplete trailing invalid UTF-8 bytes safely (never emit broken code points)

  // Step 2: Assemble words according to word boundary & punctuation rules
  std::vector<PendingWord> words;
  std::string pending_lead;
  bool pending_space = false;

  for (const auto& pc : pieces) {
    const bool has_space_prefix = !pc.text.empty() && (pc.text[0] == ' ' || pc.text[0] == '\t');
    const bool leading_space = pending_space || has_space_prefix;
    std::string trimmed = tx::trim_ascii(pc.text);
    if (trimmed.empty()) {
      if (has_space_prefix) pending_space = true;
      continue;
    }
    pending_space = false;

    const double t0_sec = static_cast<double>(pc.t0) * 0.01;
    const double t1_sec = static_cast<double>(pc.t1) * 0.01;
    const double dtw_sec = (opts.use_dtw && pc.t_dtw >= 0) ? (static_cast<double>(pc.t_dtw) * 0.01) : -1.0;

    if (is_pure_punctuation(trimmed)) {
      const bool space_preceded_open_quote = (leading_space && trimmed == "\"");
      if (starts_with_opening_punct(trimmed) || space_preceded_open_quote) {
        pending_lead += trimmed;
      } else if (!words.empty()) {
        words.back().text += trimmed;
        words.back().last_t1_sec = std::max(words.back().last_t1_sec, t1_sec);
        words.back().prob_sum += pc.p;
        words.back().prob_count += 1;
      } else {
        pending_lead += trimmed;
      }
      continue;
    }

    const bool starts_new = words.empty() || leading_space || no_space || !pending_lead.empty();
    if (starts_new) {
      PendingWord w;
      w.text = pending_lead + trimmed;
      pending_lead.clear();
      w.start_sec = (dtw_sec >= 0.0) ? dtw_sec : t0_sec;
      w.first_dtw_sec = dtw_sec;
      w.last_t1_sec = t1_sec;
      w.end_sec = t1_sec;
      w.prob_sum = pc.p;
      w.prob_count = 1;
      words.push_back(std::move(w));
    } else {
      auto& cur = words.back();
      cur.text += trimmed;
      cur.last_t1_sec = std::max(cur.last_t1_sec, t1_sec);
      cur.end_sec = cur.last_t1_sec;
      cur.prob_sum += pc.p;
      cur.prob_count += 1;
    }
  }

  if (!pending_lead.empty() && !words.empty()) {
    words.back().text += pending_lead;
  }

  // Step 3: Resolve DTW end times, clamp to span bounds, enforce >= 0.02 s duration,
  // monotonic starts across segments/spans, and add timelineOffsetSec.
  double prev_end = (opts.prev_end_sec != nullptr) ? *opts.prev_end_sec : -1.0;
  const double max_local = opts.max_local_sec;
  const double max_tl = (max_local > 0.0) ? (opts.timeline_offset_sec + max_local) : -1.0;

  for (size_t i = 0; i < words.size(); ++i) {
    auto& w = words[i];
    double start = w.start_sec;
    double end = w.last_t1_sec;

    if (opts.use_dtw && w.first_dtw_sec >= 0.0) {
      start = w.first_dtw_sec;
      double candidate_end = (w.last_t1_sec > start) ? w.last_t1_sec : seg_t1;
      if (seg_t1 > start) {
        candidate_end = (candidate_end > start) ? std::min(candidate_end, seg_t1) : seg_t1;
      }
      if (i + 1 < words.size()) {
        const double next_start =
            (words[i + 1].first_dtw_sec >= 0.0) ? words[i + 1].first_dtw_sec : words[i + 1].start_sec;
        if (next_start > start) {
          candidate_end = (candidate_end > start) ? std::min(candidate_end, next_start) : next_start;
        }
      }
      end = candidate_end;
    }

    start = std::max(0.0, start);
    end = std::max(0.0, end);
    if (max_local > 0.0) {
      start = std::min(start, max_local);
      end = std::min(end, max_local);
    }

    double tl_start = start + opts.timeline_offset_sec;
    double tl_end = end + opts.timeline_offset_sec;

    if (prev_end >= 0.0 && tl_start < prev_end) {
      tl_start = prev_end;
    }
    if (tl_end < tl_start + 0.02) {
      tl_end = tl_start + 0.02;
    }
    if (max_tl >= 0.0) {
      if (tl_start > max_tl) tl_start = max_tl;
      if (tl_end > max_tl) tl_end = std::max(tl_start, max_tl);
    }
    prev_end = tl_end;

    Word out_w;
    out_w.text = w.text;
    out_w.start_sec = tl_start;
    out_w.end_sec = tl_end;
    out_w.probability = static_cast<float>(w.prob_sum / static_cast<double>(std::max(1, w.prob_count)));
    seg.words.push_back(std::move(out_w));
  }

  if (opts.prev_end_sec != nullptr) {
    *opts.prev_end_sec = prev_end;
  }

  if (!seg.words.empty()) {
    seg.start_sec = seg.words.front().start_sec;
    seg.end_sec = seg.words.back().end_sec;
    for (size_t i = 0; i < seg.words.size(); ++i) {
      if (i > 0 && !no_space) seg.text.push_back(' ');
      seg.text += seg.words[i].text;
    }
  } else {
    double s0 = std::max(0.0, seg_t0);
    double s1 = std::max(s0, seg_t1);
    if (max_local > 0.0) {
      s0 = std::min(s0, max_local);
      s1 = std::min(s1, max_local);
    }
    seg.start_sec = s0 + opts.timeline_offset_sec;
    seg.end_sec = std::max(seg.start_sec, s1 + opts.timeline_offset_sec);
  }

  return seg;
}

std::vector<Segment> assemble_segments(std::span<const RawSegment> raw_segments, const AssembleOptions& opts) {
  std::vector<Segment> out;
  out.reserve(raw_segments.size());
  double prev_end = (opts.prev_end_sec != nullptr) ? *opts.prev_end_sec : -1.0;
  AssembleOptions seg_opts = opts;
  seg_opts.prev_end_sec = &prev_end;
  for (size_t i = 0; i < raw_segments.size(); ++i) {
    auto seg = assemble_segment(raw_segments[i], static_cast<int>(out.size()), seg_opts);
    if (!seg.words.empty()) {
      out.push_back(std::move(seg));
    }
  }
  if (opts.prev_end_sec != nullptr) {
    *opts.prev_end_sec = prev_end;
  }
  return out;
}

} // namespace tx::stt
