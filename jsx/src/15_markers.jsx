/* spec: ARCHITECTURE §3.4 — marker.* handlers */
TX.serializeMarker = function (m) {
  return {
    guid: String(m.guid || ''),
    startTicks: TX.toTickString(m.start),
    endTicks: TX.toTickString(m.end),
    name: String(m.name || ''),
    comments: String(m.comments || ''),
    colorIndex: typeof m.getColorByIndex === 'function' ? Number(m.getColorByIndex()) : Number(m.colorIndex || 0),
    type: String(m.type || 'Comment')
  };
};

TX.handlers['marker.list'] = function (params) {
  var seq = TX.findSequence(params && params.sequenceId);
  var out = [];
  if (!seq.markers) {
    return out;
  }
  var cur = seq.markers.getFirstMarker();
  while (cur) {
    out.push(TX.serializeMarker(cur));
    cur = seq.markers.getNextMarker(cur);
  }
  return out;
};

TX.handlers['marker.upsert'] = function (params) {
  if (!params || !params.markers) {
    throw TX.err('BAD_PARAMS', 'markers array is required');
  }
  var seq = TX.findSequence(params.sequenceId);
  if (!seq.markers) {
    throw TX.err('UNSUPPORTED', 'Sequence.markers is not available');
  }
  var existingByGuid = {};
  var cur = seq.markers.getFirstMarker();
  while (cur) {
    existingByGuid[String(cur.guid)] = cur;
    cur = seq.markers.getNextMarker(cur);
  }
  var out = [];
  for (var i = 0; i < params.markers.length; i++) {
    var mw = params.markers[i];
    var wantStart = String(mw.startTicks);
    var m = mw.guid && existingByGuid[mw.guid] ? existingByGuid[mw.guid] : null;
    if (m) {
      /* Marker.start is read-only after creation in Premiere Pro: delete + recreate if start moved */
      if (TX.cmpTicks(TX.toTickString(m.start), wantStart) !== 0) {
        if (typeof seq.markers.deleteMarker === 'function') {
          seq.markers.deleteMarker(m);
        }
        m = null;
      }
    }
    if (!m) {
      m = seq.markers.createMarker(TX.ticksToSeconds(wantStart));
      if (!m) {
        throw TX.err('DOM_ERROR', 'Sequence.markers.createMarker failed');
      }
    }
    if (mw.endTicks !== undefined && TX.cmpTicks(mw.endTicks, wantStart) > 0) {
      try {
        m.end = TX.makeTime(mw.endTicks);
      } catch (eEndTime) {
        m.end = TX.ticksToSeconds(mw.endTicks);
      }
    }
    m.name = String(mw.name || '');
    m.comments = String(mw.comments || '');
    if (mw.colorIndex !== undefined && typeof m.setColorByIndex === 'function') {
      m.setColorByIndex(Number(mw.colorIndex));
    }
    out.push(TX.serializeMarker(m));
  }
  return out;
};

TX.handlers['marker.remove'] = function (params) {
  if (!params || !params.guids) {
    throw TX.err('BAD_PARAMS', 'guids array is required');
  }
  var seq = TX.findSequence(params.sequenceId);
  if (!seq.markers) {
    return null;
  }
  var toRemove = [];
  var cur = seq.markers.getFirstMarker();
  while (cur) {
    if (params.guids.indexOf(String(cur.guid)) !== -1) {
      toRemove.push(cur);
    }
    cur = seq.markers.getNextMarker(cur);
  }
  for (var i = 0; i < toRemove.length; i++) {
    seq.markers.deleteMarker(toRemove[i]);
  }
  return null;
};
