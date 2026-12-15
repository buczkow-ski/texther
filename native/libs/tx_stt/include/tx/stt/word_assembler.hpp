// spec: NATIVE_STACK §4.3, §10 (Pure, unit-tested word assembly incl. Polish UTF-8 split tokens)
#pragma once

#include <span>
#include <string_view>
#include <vector>

#include "tx/stt/types.hpp"

namespace tx::stt {

struct AssembleOptions {
  std::string language = "en";
  bool use_dtw = true;
  double timeline_offset_sec = 0.0;
  // Optional upper bound for local (span-relative) timestamps; <= 0 disables clamping.
  double max_local_sec = -1.0;
  // Optional pointer to carry monotonic previous word end (in timeline seconds) across segments/spans/chunks.
  double* prev_end_sec = nullptr;
};

bool is_no_space_language(std::string_view lang);

Segment assemble_segment(const RawSegment& raw, int segment_id, const AssembleOptions& opts);
std::vector<Segment> assemble_segments(std::span<const RawSegment> raw_segments, const AssembleOptions& opts);

} // namespace tx::stt
