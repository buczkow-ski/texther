/* spec: ARCHITECTURE §3.4 — project.* handlers */
TX.readAudioSampleRate = function (settings) {
  if (settings && settings.audioSampleRate !== undefined && settings.audioSampleRate !== null) {
    if (typeof settings.audioSampleRate === 'number' && isFinite(settings.audioSampleRate) && settings.audioSampleRate > 1000) {
      return Math.round(settings.audioSampleRate);
    }
    if (typeof settings.audioSampleRate === 'object' && settings.audioSampleRate.seconds > 0) {
      var inv = Math.round(1 / Number(settings.audioSampleRate.seconds));
      if (isFinite(inv) && inv >= 8000 && inv <= 384000) {
        return inv;
      }
    }
  }
  return 48000;
};

TX.sequenceSummary = function (seq, activeId) {
  var settings = null;
  try {
    settings = seq.getSettings ? seq.getSettings() : null;
  } catch (ignore) {}
  var tpf = seq.timebase ? String(seq.timebase) : '10160640000';
  var tpfNum = Number(tpf);
  var fps = isFinite(tpfNum) && tpfNum > 0 ? TX.TICKS_PER_SECOND / tpfNum : 25;
  var w = settings && settings.videoFrameWidth ? Number(settings.videoFrameWidth) : 1920;
  var h = settings && settings.videoFrameHeight ? Number(settings.videoFrameHeight) : 1080;
  var endTicks = TX.toTickString(seq.end);
  return {
    sequenceId: String(seq.sequenceID),
    name: String(seq.name || 'Sequence'),
    durationTicks: endTicks,
    fps: fps,
    width: isFinite(w) && w > 0 ? w : 1920,
    height: isFinite(h) && h > 0 ? h : 1080,
    isActive: String(seq.sequenceID) === String(activeId)
  };
};

TX.ensureBinPath = function (proj, binPath) {
  var cur = proj.rootItem;
  if (!binPath) {
    return cur;
  }
  var parts = String(binPath).replace(/\\/g, '/').split('/');
  for (var i = 0; i < parts.length; i++) {
    var seg = parts[i].trim();
    if (!seg) {
      continue;
    }
    var found = null;
    if (cur.children) {
      for (var j = 0; j < cur.children.numItems; j++) {
        var child = cur.children[j];
        if (child && child.name === seg && child.type === 2) {
          found = child;
          break;
        }
      }
    }
    if (!found) {
      var created = cur.createBin(seg);
      if (created && typeof created === 'object') {
        found = created;
      } else if (cur.children) {
        for (var k = 0; k < cur.children.numItems; k++) {
          var child2 = cur.children[k];
          if (child2 && child2.name === seg && child2.type === 2) {
            found = child2;
            break;
          }
        }
      }
      if (!found) {
        throw TX.err('DOM_ERROR', 'Failed to create bin: ' + seg);
      }
    }
    cur = found;
  }
  return cur;
};

TX.handlers['project.info'] = function () {
  if (typeof app === 'undefined' || !app || !app.project) {
    return null;
  }
  var p = app.project;
  var pathStr = p.path ? String(p.path) : '';
  return {
    name: String(p.name || 'Untitled'),
    path: pathStr,
    documentID: String(p.documentID || ''),
    saved: pathStr.length > 0
  };
};

TX.handlers['project.ensureBin'] = function (params) {
  var proj = TX.requireProject();
  if (!params || !params.path) {
    throw TX.err('BAD_PARAMS', 'bin path is required');
  }
  var bin = TX.ensureBinPath(proj, params.path);
  return {
    nodeId: String(bin.nodeId),
    treePath: String(bin.treePath || '/' + params.path)
  };
};

TX.handlers['project.importFiles'] = function (params) {
  var proj = TX.requireProject();
  if (!params || !params.paths || params.paths.length === 0) {
    throw TX.err('BAD_PARAMS', 'paths array is required');
  }
  var targetBin = params.binPath ? TX.ensureBinPath(proj, params.binPath) : proj.rootItem;
  var beforeIds = {};
  if (targetBin.children) {
    for (var b = 0; b < targetBin.children.numItems; b++) {
      var existing = targetBin.children[b];
      if (existing) {
        beforeIds[String(existing.nodeId)] = true;
      }
    }
  }
  var nativePaths = [];
  var pIdx;
  for (pIdx = 0; pIdx < params.paths.length; pIdx++) {
    nativePaths.push(TX.toNativePath(params.paths[pIdx]));
  }
  var ok = proj.importFiles(nativePaths, true, targetBin, !!params.asNumberedStills);
  if (ok === false) {
    throw TX.err('DOM_ERROR', 'Premiere failed to import files');
  }
  var rawAdded = [];
  if (targetBin.children) {
    for (var i = 0; i < targetBin.children.numItems; i++) {
      var it = targetBin.children[i];
      if (it && !beforeIds[String(it.nodeId)]) {
        var mp = '';
        try {
          mp = typeof it.getMediaPath === 'function' ? String(it.getMediaPath() || '') : '';
        } catch (ignoreMp) {}
        rawAdded.push({
          ref: {
            nodeId: String(it.nodeId),
            treePath: String(it.treePath || '/' + it.name)
          },
          pathKey: TX.normPathKey(mp),
          nameKey: String(it.name || '').toLowerCase(),
          used: false
        });
      }
    }
  }
  /* Reorder newly imported items to match params.paths order */
  var ordered = [];
  for (pIdx = 0; pIdx < params.paths.length; pIdx++) {
    var wantKey = TX.normPathKey(nativePaths[pIdx]);
    var origKey = TX.normPathKey(params.paths[pIdx]);
    var slashIdx = wantKey.lastIndexOf('/');
    var wantBase = slashIdx >= 0 ? wantKey.slice(slashIdx + 1) : wantKey;
    var matchIdx = -1;
    var aIdx;
    for (aIdx = 0; aIdx < rawAdded.length; aIdx++) {
      if (!rawAdded[aIdx].used && (rawAdded[aIdx].pathKey === wantKey || rawAdded[aIdx].pathKey === origKey)) {
        matchIdx = aIdx;
        break;
      }
    }
    if (matchIdx === -1 && wantBase) {
      for (aIdx = 0; aIdx < rawAdded.length; aIdx++) {
        if (!rawAdded[aIdx].used && rawAdded[aIdx].nameKey === wantBase) {
          matchIdx = aIdx;
          break;
        }
      }
    }
    if (matchIdx >= 0) {
      rawAdded[matchIdx].used = true;
      ordered.push(rawAdded[matchIdx].ref);
    }
  }
  for (var rem = 0; rem < rawAdded.length; rem++) {
    if (!rawAdded[rem].used) {
      ordered.push(rawAdded[rem].ref);
    }
  }
  return ordered;
};

TX.handlers['project.findItems'] = function (params) {
  var proj = TX.requireProject();
  var out = [];
  var wantPath = params && params.mediaPath ? TX.normPathKey(params.mediaPath) : null;
  var wantName = params && params.name ? String(params.name).toLowerCase() : null;

  function walk(item) {
    if (!item) {
      return;
    }
    var mp = typeof item.getMediaPath === 'function' ? String(item.getMediaPath() || '') : '';
    var nm = String(item.name || '');
    var match = true;
    if (wantPath && TX.normPathKey(mp) !== wantPath) {
      match = false;
    }
    if (wantName && nm.toLowerCase().indexOf(wantName) === -1) {
      match = false;
    }
    if (match && item !== proj.rootItem) {
      var kind = item.type === 2 ? 'bin' : item.isSequence && item.isSequence() ? 'sequence' : 'clip';
      out.push({
        nodeId: String(item.nodeId),
        treePath: String(item.treePath || '/' + nm),
        name: nm,
        mediaPath: mp || null,
        type: kind,
        offline: typeof item.isOffline === 'function' ? !!item.isOffline() : false
      });
    }
    if (item.children) {
      for (var i = 0; i < item.children.numItems; i++) {
        walk(item.children[i]);
      }
    }
  }

  walk(proj.rootItem);
  return out;
};

TX.handlers['project.listSequences'] = function () {
  var proj = TX.requireProject();
  var activeId = proj.activeSequence ? proj.activeSequence.sequenceID : '';
  var out = [];
  if (proj.sequences) {
    for (var i = 0; i < proj.sequences.numSequences; i++) {
      if (!proj.sequences[i]) {
        continue;
      }
      out.push(TX.sequenceSummary(proj.sequences[i], activeId));
    }
  }
  return out;
};

TX.handlers['project.itemUsage'] = function (params) {
  var proj = TX.requireProject();
  var ids = (params && params.nodeIds) || [];
  var wanted = {};
  var result = {};
  var i;
  for (i = 0; i < ids.length; i++) {
    wanted[ids[i]] = true;
    result[ids[i]] = [];
  }
  if (!proj.sequences) {
    return result;
  }
  for (var s = 0; s < proj.sequences.numSequences; s++) {
    var seq = proj.sequences[s];
    if (!seq) {
      continue;
    }
    var counts = {};
    var trackLists = [seq.videoTracks, seq.audioTracks];
    for (var tl = 0; tl < trackLists.length; tl++) {
      var tracks = trackLists[tl];
      if (!tracks) {
        continue;
      }
      for (var t = 0; t < tracks.numTracks; t++) {
        var tr = tracks[t];
        if (!tr || !tr.clips) {
          continue;
        }
        for (var c = 0; c < tr.clips.numItems; c++) {
          var cl = tr.clips[c];
          var pid = cl && cl.projectItem ? String(cl.projectItem.nodeId) : null;
          if (pid && wanted[pid]) {
            counts[pid] = (counts[pid] || 0) + 1;
          }
        }
      }
    }
    for (var k in counts) {
      if (counts.hasOwnProperty(k)) {
        result[k].push({ sequenceId: String(seq.sequenceID), count: counts[k] });
      }
    }
  }
  return result;
};

TX.handlers['project.save'] = function () {
  var proj = TX.requireProject();
  if (typeof proj.save === 'function') {
    proj.save();
  }
  return null;
};
