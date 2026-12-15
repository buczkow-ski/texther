/* spec: ARCHITECTURE §3.4 — clip.* handlers */
TX.handlers['clip.place'] = function (params) {
  if (!params || !params.itemNodeId || params.startTicks === undefined) {
    throw TX.err('BAD_PARAMS', 'itemNodeId and startTicks are required');
  }
  var proj = TX.requireProject();
  var seq = TX.findSequence(params.sequenceId);
  var item = TX.findProjectItemByNodeId(proj.rootItem, params.itemNodeId);
  if (!item) {
    throw TX.err('NOT_FOUND', 'ProjectItem not found: ' + params.itemNodeId);
  }
  var trackType = params.trackType || 'video';
  var trackIndex = Number(params.trackIndex || 0);
  var tr = TX.resolveTrack(seq, trackType, trackIndex);
  TX.assertTrackUnlocked(tr, trackType + '[' + trackIndex + ']');

  var beforeNodeIds = {};
  if (tr.clips) {
    for (var bi = 0; bi < tr.clips.numItems; bi++) {
      var bc = tr.clips[bi];
      if (bc && bc.nodeId !== undefined) {
        beforeNodeIds[String(bc.nodeId)] = true;
      }
    }
  }

  var t = TX.makeTime(params.startTicks);
  var placed = null;
  if (params.mode === 'insert' && typeof tr.insertClip === 'function') {
    placed = tr.insertClip(item, t);
  } else if (typeof tr.overwriteClip === 'function') {
    placed = tr.overwriteClip(item, t);
  } else {
    throw TX.err('UNSUPPORTED', 'Track clip placement API unavailable');
  }
  if (placed === false) {
    throw TX.err('DOM_ERROR', 'Premiere failed to place clip on track');
  }

  var placedIndex = -1;
  var tpf = seq.timebase ? Number(seq.timebase) : 10160640000;
  var targetTicks = TX.toTickString(params.startTicks);
  var wantItemId = String(params.itemNodeId);

  if (!placed || typeof placed !== 'object' || placed.start === undefined) {
    placed = null;
    if (tr.clips && tr.clips.numItems > 0) {
      var bestDist = tpf + 1;
      for (var ci = tr.clips.numItems - 1; ci >= 0; ci--) {
        var cand = tr.clips[ci];
        if (!cand || cand.start === undefined) {
          continue;
        }
        if (beforeNodeIds[String(cand.nodeId)]) {
          continue;
        }
        if (!cand.projectItem || String(cand.projectItem.nodeId) !== wantItemId) {
          continue;
        }
        var dist = Number(TX.absDiffTicks(TX.toTickString(cand.start), targetTicks));
        if (isFinite(dist) && dist <= tpf && dist < bestDist) {
          bestDist = dist;
          placed = cand;
          placedIndex = ci;
          if (dist === 0) {
            break;
          }
        }
      }
    }
    if (!placed) {
      throw TX.err('DOM_ERROR', 'Placed clip could not be located on track');
    }
  } else if (tr.clips && tr.clips.numItems > 0) {
    for (var cj = tr.clips.numItems - 1; cj >= 0; cj--) {
      if (tr.clips[cj] === placed || (tr.clips[cj] && String(tr.clips[cj].nodeId) === String(placed.nodeId))) {
        placedIndex = cj;
        break;
      }
    }
  }

  if (placed && params.durationTicks) {
    var actualStart = TX.toTickString(placed.start);
    placed.end = TX.makeTime(TX.addPosTicks(actualStart, params.durationTicks));
  }
  return {
    sequenceId: String(seq.sequenceID),
    trackType: trackType,
    trackIndex: trackIndex,
    clipIndex: placedIndex >= 0 ? placedIndex : 0,
    nodeId: placed ? String(placed.nodeId) : ''
  };
};

TX.handlers['clip.razor'] = function (params) {
  if (!TX.enableQE()) {
    throw TX.err('QE_UNAVAILABLE', 'QE DOM is unavailable for clip.razor');
  }
  var seq = TX.findSequence(params && params.sequenceId);
  TX.ensureActiveSequence(seq);
  var qseq = qe.project.getActiveSequence();
  if (!qseq) {
    throw TX.err('NO_SEQUENCE', 'No active QE sequence');
  }
  var cuts = (params && params.cuts) || [];
  var prevPos = '0';
  try {
    if (typeof seq.getPlayerPosition === 'function') {
      prevPos = TX.toTickString(seq.getPlayerPosition());
    }
  } catch (ignorePrev) {}

  var applied = 0;
  try {
    for (var i = 0; i < cuts.length; i++) {
      var entry = cuts[i];
      var trackType = entry.trackType === 'audio' ? 'audio' : 'video';
      var trackIdx = Number(entry.trackIndex);
      var domTrack = TX.resolveTrack(seq, trackType, trackIdx);
      TX.assertTrackUnlocked(domTrack, trackType + '[' + trackIdx + ']');

      var qTrack =
        trackType === 'audio'
          ? qseq.getAudioTrackAt(trackIdx)
          : qseq.getVideoTrackAt(trackIdx);
      if (!qTrack || typeof qTrack.razor !== 'function') {
        continue;
      }
      var ticksArr = entry.ticks || [];
      for (var j = 0; j < ticksArr.length; j++) {
        var tc = TX.qeTimecodeAt(seq, qseq, String(ticksArr[j]));
        qTrack.razor(tc);
        applied++;
      }
    }
  } finally {
    try {
      if (typeof seq.setPlayerPosition === 'function') {
        seq.setPlayerPosition(prevPos);
      }
    } catch (ignoreRestore) {}
  }
  return { applied: applied };
};

TX.handlers['clip.removeRanges'] = function (params) {
  if (!params || !params.ranges) {
    throw TX.err('BAD_PARAMS', 'ranges are required');
  }
  var seq = TX.findSequence(params.sequenceId);
  var ranges = params.ranges;
  var ripple = !!params.ripple;
  var removed = 0;

  /* Process ranges from latest to earliest so ripple shifts do not invalidate earlier timestamps */
  var sorted = [];
  var i;
  for (i = 0; i < ranges.length; i++) {
    sorted.push(ranges[i]);
  }
  sorted.sort(function (a, b) {
    return TX.cmpTicks(b.startTicks, a.startTicks);
  });

  var useQe = TX.enableQE();
  var qseq = null;
  if (useQe) {
    TX.ensureActiveSequence(seq);
    qseq = qe.project.getActiveSequence();
  }

  var tpf = seq.timebase ? Number(seq.timebase) : 10160640000;
  if (!isFinite(tpf) || tpf <= 0) {
    tpf = 10160640000;
  }
  var halfFrameStr = String(Math.max(1, Math.ceil(tpf / 2) + 1));

  var prevPos = '0';
  try {
    if (typeof seq.getPlayerPosition === 'function') {
      prevPos = TX.toTickString(seq.getPlayerPosition());
    }
  } catch (ignorePrev) {}

  function trackSelected(trackType, idx) {
    if (params.tracks === 'all' || !params.tracks) {
      return true;
    }
    var arr = trackType === 'audio' ? params.tracks.audio : params.tracks.video;
    return arr && arr.indexOf(idx) !== -1;
  }

  function hasClipSpanning(tr, boundaryMinusTol, boundaryPlusTol) {
    if (!tr || !tr.clips) {
      return false;
    }
    for (var k = 0; k < tr.clips.numItems; k++) {
      var cl = tr.clips[k];
      if (!cl) {
        continue;
      }
      var cs = TX.toTickString(cl.start);
      var ce = TX.toTickString(cl.end);
      if (TX.cmpTicks(cs, boundaryMinusTol) < 0 && TX.cmpTicks(ce, boundaryPlusTol) > 0) {
        return true;
      }
    }
    return false;
  }

  try {
    for (var r = 0; r < sorted.length; r++) {
      var rg = sorted[r];
      var delta = TX.subPosTicks(rg.endTicks, rg.startTicks);
      if (TX.cmpTicks(delta, '0') <= 0) {
        continue;
      }
      var startMinusTol = TX.cmpTicks(rg.startTicks, halfFrameStr) > 0 ? TX.subPosTicks(rg.startTicks, halfFrameStr) : '0';
      var startPlusTol = TX.addPosTicks(rg.startTicks, halfFrameStr);
      var endMinusTol = TX.cmpTicks(rg.endTicks, halfFrameStr) > 0 ? TX.subPosTicks(rg.endTicks, halfFrameStr) : '0';
      var endPlusTol = TX.addPosTicks(rg.endTicks, halfFrameStr);

      var lists = [
        { type: 'video', tracks: seq.videoTracks },
        { type: 'audio', tracks: seq.audioTracks }
      ];
      for (var l = 0; l < lists.length; l++) {
        var list = lists[l].tracks;
        if (!list) {
          continue;
        }
        for (var t = 0; t < list.numTracks; t++) {
          if (!trackSelected(lists[l].type, t)) {
            continue;
          }
          var tr = list[t];
          if (!tr || !tr.clips || (typeof tr.isLocked === 'function' && tr.isLocked())) {
            continue;
          }
          var razorOk = true;
          var needsStartCut = hasClipSpanning(tr, startMinusTol, startPlusTol);
          var needsEndCut = hasClipSpanning(tr, endMinusTol, endPlusTol);
          if (needsStartCut || needsEndCut) {
            if (!qseq) {
              razorOk = false;
            } else {
              var qt =
                lists[l].type === 'audio' ? qseq.getAudioTrackAt(t) : qseq.getVideoTrackAt(t);
              if (!qt || typeof qt.razor !== 'function') {
                razorOk = false;
              } else {
                try {
                  if (needsStartCut) {
                    qt.razor(TX.qeTimecodeAt(seq, qseq, rg.startTicks));
                  }
                  if (needsEndCut) {
                    qt.razor(TX.qeTimecodeAt(seq, qseq, rg.endTicks));
                  }
                } catch (eRazor) {
                  razorOk = false;
                }
                if (
                  hasClipSpanning(tr, startMinusTol, startPlusTol) ||
                  hasClipSpanning(tr, endMinusTol, endPlusTol)
                ) {
                  razorOk = false;
                }
              }
            }
          }

          /* Remove clips inside [startTicks - halfFrame, endTicks + halfFrame] */
          for (var c = tr.clips.numItems - 1; c >= 0; c--) {
            var cl = tr.clips[c];
            if (!cl) {
              continue;
            }
            var cs = TX.toTickString(cl.start);
            var ce = TX.toTickString(cl.end);
            if (TX.cmpTicks(cs, startMinusTol) >= 0 && TX.cmpTicks(ce, endPlusTol) <= 0) {
              if (typeof cl.remove === 'function') {
                cl.remove(false, false);
                removed++;
              }
            }
          }

          /* Abort ripple on this track if razor failed to split spanning clips */
          if (ripple && razorOk) {
            var negDeltaTime = TX.makeTime('-' + delta);
            for (var m = 0; m < tr.clips.numItems; m++) {
              var mc = tr.clips[m];
              if (!mc) {
                continue;
              }
              var ms = TX.toTickString(mc.start);
              if (TX.cmpTicks(ms, endMinusTol) >= 0) {
                if (typeof mc.move === 'function') {
                  mc.move(negDeltaTime);
                } else {
                  mc.start = TX.makeTime(TX.subPosTicks(ms, delta));
                  mc.end = TX.makeTime(TX.subPosTicks(TX.toTickString(mc.end), delta));
                }
              }
            }
          }
        }
      }
    }
  } finally {
    try {
      if (typeof seq.setPlayerPosition === 'function') {
        seq.setPlayerPosition(prevPos);
      }
    } catch (ignoreRestore) {}
  }
  return { removed: removed };
};

TX.handlers['clip.setDisabled'] = function (params) {
  if (!params || !params.clips) {
    throw TX.err('BAD_PARAMS', 'clips array is required');
  }
  var disabled = !!params.disabled;
  for (var i = 0; i < params.clips.length; i++) {
    var r = TX.resolveClip(params.clips[i]);
    TX.assertTrackUnlocked(r.track);
    r.clip.disabled = disabled;
  }
  return null;
};

TX.handlers['clip.setProps'] = function (params) {
  if (!params || !params.clip) {
    throw TX.err('BAD_PARAMS', 'clip ref is required');
  }
  var r = TX.resolveClip(params.clip);
  TX.assertTrackUnlocked(r.track);
  var cl = r.clip;
  if (params.name !== undefined) {
    cl.name = String(params.name);
  }
  var hasStart = params.startTicks !== undefined;
  var hasEnd = params.endTicks !== undefined;
  if (hasStart && hasEnd) {
    var oldStart = TX.toTickString(cl.start);
    var oldEnd = TX.toTickString(cl.end);
    var newStart = TX.toTickString(params.startTicks);
    var newEnd = TX.toTickString(params.endTicks);
    var oldDur = TX.subTicks(oldEnd, oldStart);
    var newDur = TX.subTicks(newEnd, newStart);
    if (oldDur === newDur && typeof cl.move === 'function') {
      var shift = TX.subTicks(newStart, oldStart);
      if (shift !== '0') {
        cl.move(TX.makeTime(shift));
      }
    } else if (TX.cmpTicks(newStart, oldStart) > 0) {
      /* Shifting forward: assign end before start to avoid clamping start against old end */
      cl.end = TX.makeTime(newEnd);
      cl.start = TX.makeTime(newStart);
    } else {
      cl.start = TX.makeTime(newStart);
      cl.end = TX.makeTime(newEnd);
    }
  } else if (hasStart) {
    cl.start = TX.makeTime(params.startTicks);
  } else if (hasEnd) {
    cl.end = TX.makeTime(params.endTicks);
  }
  if (params.inTicks !== undefined) {
    cl.inPoint = TX.makeTime(params.inTicks);
  }
  if (params.outTicks !== undefined) {
    cl.outPoint = TX.makeTime(params.outTicks);
  }
  return null;
};

TX.handlers['clip.remove'] = function (params) {
  if (!params || !params.clips) {
    throw TX.err('BAD_PARAMS', 'clips array is required');
  }
  var ripple = !!params.ripple;
  var targets = [];
  var i;
  for (i = 0; i < params.clips.length; i++) {
    var ref = params.clips[i];
    var r = null;
    try {
      r = TX.resolveClip(ref);
    } catch (eRes) {
      if (eRes && eRes.txCode === 'NOT_FOUND') {
        continue;
      }
      throw eRes;
    }
    TX.assertTrackUnlocked(r.track);
    targets.push({
      ref: ref,
      startTicks: TX.toTickString(r.clip.start)
    });
  }
  if (ripple && targets.length > 1) {
    targets.sort(function (a, b) {
      return TX.cmpTicks(b.startTicks, a.startTicks);
    });
  }
  for (i = 0; i < targets.length; i++) {
    var cur = null;
    try {
      cur = TX.resolveClip(targets[i].ref);
    } catch (eGone) {
      /* Already removed (e.g. linked audio/video clip removed earlier in batch) */
      if (eGone && eGone.txCode === 'NOT_FOUND') {
        continue;
      }
      throw eGone;
    }
    if (typeof cur.clip.remove === 'function') {
      cur.clip.remove(ripple, true);
    }
  }
  return null;
};

TX.handlers['clip.components'] = function (params) {
  if (!params || !params.clip) {
    throw TX.err('BAD_PARAMS', 'clip ref is required');
  }
  var r = TX.resolveClip(params.clip);
  return TX.serializeComponents(r.clip, true, params.withValues !== false);
};
