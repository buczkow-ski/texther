/* spec: ARCHITECTURE §3.3 — resolve project, sequence, track, clip, component, param refs */
TX.requireProject = function () {
  if (typeof app === 'undefined' || !app || !app.project) {
    throw TX.err('NO_PROJECT', 'No active Premiere Pro project');
  }
  return app.project;
};

TX.findSequence = function (sequenceId) {
  var proj = TX.requireProject();
  if (!sequenceId) {
    if (!proj.activeSequence) {
      throw TX.err('NO_SEQUENCE', 'No active sequence');
    }
    return proj.activeSequence;
  }
  var seqs = proj.sequences;
  if (seqs) {
    for (var i = 0; i < seqs.numSequences; i++) {
      var s = seqs[i];
      if (s && s.sequenceID === sequenceId) {
        return s;
      }
    }
  }
  if (proj.activeSequence && proj.activeSequence.sequenceID === sequenceId) {
    return proj.activeSequence;
  }
  throw TX.err('NOT_FOUND', 'Sequence not found: ' + sequenceId);
};

/* Ensure target sequence is the active sequence before QE operations. */
TX.ensureActiveSequence = function (seq) {
  var proj = TX.requireProject();
  if (!seq) {
    throw TX.err('NO_SEQUENCE', 'Sequence is required');
  }
  if (proj.activeSequence && String(proj.activeSequence.sequenceID) === String(seq.sequenceID)) {
    return;
  }
  if (typeof proj.openSequence === 'function') {
    proj.openSequence(seq.sequenceID);
  } else {
    proj.activeSequence = seq;
  }
};

TX.resolveTrack = function (seq, trackType, trackIndex) {
  var list = trackType === 'audio' ? seq.audioTracks : seq.videoTracks;
  if (!list || trackIndex < 0 || trackIndex >= list.numTracks) {
    throw TX.err('NOT_FOUND', 'Track not found: ' + trackType + '[' + trackIndex + ']');
  }
  return list[trackIndex];
};

TX.assertTrackUnlocked = function (track, label) {
  if (track && typeof track.isLocked === 'function' && track.isLocked()) {
    throw TX.err('LOCKED_TRACK', 'Track is locked' + (label ? ': ' + label : ''));
  }
};

TX.resolveClip = function (ref) {
  if (!ref || !ref.nodeId) {
    throw TX.err('BAD_PARAMS', 'ClipRef with nodeId is required');
  }
  var seq = TX.findSequence(ref.sequenceId);
  var list = ref.trackType === 'audio' ? seq.audioTracks : seq.videoTracks;
  var track;
  var i;
  var j;
  var clip;

  if (list && ref.trackIndex >= 0 && ref.trackIndex < list.numTracks) {
    track = list[ref.trackIndex];
    if (track && track.clips) {
      if (ref.clipIndex >= 0 && ref.clipIndex < track.clips.numItems) {
        clip = track.clips[ref.clipIndex];
        if (clip && clip.nodeId === ref.nodeId) {
          return { seq: seq, track: track, clip: clip, trackIndex: ref.trackIndex, clipIndex: ref.clipIndex };
        }
      }
      for (j = 0; j < track.clips.numItems; j++) {
        clip = track.clips[j];
        if (clip && clip.nodeId === ref.nodeId) {
          return { seq: seq, track: track, clip: clip, trackIndex: ref.trackIndex, clipIndex: j };
        }
      }
    }
  }

  /* Fallback scan across all tracks of matching type */
  if (list) {
    for (i = 0; i < list.numTracks; i++) {
      track = list[i];
      if (!track || !track.clips) {
        continue;
      }
      for (j = 0; j < track.clips.numItems; j++) {
        clip = track.clips[j];
        if (clip && clip.nodeId === ref.nodeId) {
          return { seq: seq, track: track, clip: clip, trackIndex: i, clipIndex: j };
        }
      }
    }
  }
  throw TX.err('NOT_FOUND', 'Clip not found: ' + ref.nodeId);
};

/* Find the QETrackItem matching a DOM TrackItem, skipping QE "Empty" gap items. */
TX.qeFindClipItem = function (qTrack, clip, tpf, fallbackIdx) {
  if (!qTrack || typeof qTrack.getItemAt !== 'function') {
    return null;
  }
  var clipStart = clip && clip.start !== undefined ? TX.tryToTickString(clip.start) : null;
  var tol = isFinite(tpf) && tpf > 0 ? tpf : 10160640000;
  if (typeof qTrack.numItems === 'number' && qTrack.numItems > 0) {
    var best = null;
    var bestDist = tol + 1;
    var nthNonEmpty = null;
    var nonEmptyIdx = 0;
    for (var i = 0; i < qTrack.numItems; i++) {
      var cand = null;
      try {
        cand = qTrack.getItemAt(i);
      } catch (ignoreGet) {
        cand = null;
      }
      if (!cand) {
        continue;
      }
      if (cand.type === 'Empty') {
        continue;
      }
      if (fallbackIdx >= 0 && nonEmptyIdx === fallbackIdx) {
        nthNonEmpty = cand;
      }
      nonEmptyIdx++;
      if (clipStart !== null && cand.start !== undefined && cand.start !== null) {
        try {
          var candTicks = TX.tryToTickString(cand.start);
          if (candTicks !== null) {
            var dist = Number(TX.absDiffTicks(candTicks, clipStart));
            if (isFinite(dist) && dist <= tol && dist < bestDist) {
              best = cand;
              bestDist = dist;
              if (dist === 0) {
                break;
              }
            }
          }
        } catch (ignoreDist) {}
      }
    }
    if (best) {
      return best;
    }
    if (nthNonEmpty) {
      return nthNonEmpty;
    }
    return null;
  }
  if (fallbackIdx >= 0) {
    var direct = qTrack.getItemAt(fallbackIdx);
    if (direct && direct.type !== 'Empty') {
      return direct;
    }
  }
  return null;
};

TX.resolveComponent = function (ref) {
  var resolved = TX.resolveClip(ref);
  var comps = resolved.clip.components;
  if (!comps) {
    throw TX.err('NOT_FOUND', 'Clip has no components');
  }
  if (ref.componentIndex >= 0 && ref.componentIndex < comps.numItems) {
    var c = comps[ref.componentIndex];
    if (c && (!ref.matchName || c.matchName === ref.matchName)) {
      return { resolved: resolved, component: c, index: ref.componentIndex };
    }
  }
  for (var i = 0; i < comps.numItems; i++) {
    var cand = comps[i];
    if (cand && ref.matchName && cand.matchName === ref.matchName) {
      return { resolved: resolved, component: cand, index: i };
    }
  }
  throw TX.err('NOT_FOUND', 'Component not found: ' + (ref.matchName || ref.componentIndex));
};

TX.resolveParam = function (ref) {
  var cr = TX.resolveComponent(ref);
  var props = cr.component.properties;
  if (!props) {
    throw TX.err('NOT_FOUND', 'Component has no properties');
  }
  var hasIdx = ref.paramIndex !== undefined && ref.paramIndex >= 0 && ref.paramIndex < props.numItems;
  var indexedParam = hasIdx ? props[ref.paramIndex] : null;
  if (indexedParam) {
    if (
      !ref.displayName ||
      indexedParam.displayName === ref.displayName ||
      (indexedParam.matchName && (indexedParam.matchName === ref.paramMatchName || indexedParam.matchName === ref.displayName))
    ) {
      return { resolved: cr.resolved, component: cr.component, param: indexedParam };
    }
  }
  var i;
  var cand;
  /* Prefer matchName match (locale-independent) */
  for (i = 0; i < props.numItems; i++) {
    cand = props[i];
    if (!cand || !cand.matchName) {
      continue;
    }
    if ((ref.paramMatchName && cand.matchName === ref.paramMatchName) || (ref.displayName && cand.matchName === ref.displayName)) {
      return { resolved: cr.resolved, component: cr.component, param: cand };
    }
  }
  /* Scan displayName */
  if (ref.displayName) {
    for (i = 0; i < props.numItems; i++) {
      cand = props[i];
      if (cand && cand.displayName === ref.displayName) {
        return { resolved: cr.resolved, component: cr.component, param: cand };
      }
    }
  }
  /* Fallback to paramIndex when Premiere UI is localized (e.g. Polish displayName) */
  if (indexedParam) {
    return { resolved: cr.resolved, component: cr.component, param: indexedParam };
  }
  throw TX.err('NOT_FOUND', 'Param not found: ' + (ref.displayName || ref.paramIndex));
};

TX.findProjectItemByNodeId = function (root, nodeId) {
  if (!root) {
    return null;
  }
  if (root.nodeId === nodeId) {
    return root;
  }
  var kids = root.children;
  if (kids) {
    for (var i = 0; i < kids.numItems; i++) {
      var found = TX.findProjectItemByNodeId(kids[i], nodeId);
      if (found) {
        return found;
      }
    }
  }
  return null;
};

TX.enableQE = function () {
  try {
    if (typeof app !== 'undefined' && app && typeof app.enableQE === 'function') {
      app.enableQE();
    }
    if (typeof qe !== 'undefined' && qe && qe.project) {
      return true;
    }
  } catch (ignore) {}
  return false;
};
