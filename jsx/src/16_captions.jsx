/* spec: ARCHITECTURE §3.4 — captions.* handlers */
TX.handlers['captions.createTrackFromSrt'] = function (params) {
  if (!params || !params.srtPath) {
    throw TX.err('BAD_PARAMS', 'srtPath is required');
  }
  var proj = TX.requireProject();
  var seq = TX.findSequence(params.sequenceId);
  if (typeof seq.createCaptionTrack !== 'function') {
    throw TX.err('UNSUPPORTED', 'Sequence.createCaptionTrack is not available');
  }
  var imported = TX.handlers['project.importFiles']({
    paths: [String(params.srtPath)],
    binPath: 'Texther/Transcribe'
  });
  if (!imported || imported.length === 0) {
    throw TX.err('DOM_ERROR', 'Failed to import SRT file: ' + params.srtPath);
  }
  var item = TX.findProjectItemByNodeId(proj.rootItem, imported[0].nodeId);
  var startTicks = params.startTicks !== undefined ? String(params.startTicks) : '0';
  var startSec = TX.ticksToSeconds(startTicks);
  var res;
  if (typeof Sequence !== 'undefined' && Sequence.CAPTION_FORMAT_SUBTITLE !== undefined) {
    res = seq.createCaptionTrack(item, startSec, Sequence.CAPTION_FORMAT_SUBTITLE);
  } else {
    res = seq.createCaptionTrack(item, startSec);
  }
  if (res === false) {
    throw TX.err('DOM_ERROR', 'Premiere failed to create caption track from SRT');
  }
  var trackIdx = typeof res === 'number' ? res : seq.captionTracks ? Math.max(0, seq.captionTracks.numTracks - 1) : 0;
  return { trackIndex: trackIdx };
};

TX.handlers['captions.read'] = function (params) {
  var seq = TX.findSequence(params && params.sequenceId);
  if (typeof seq.getCaptions === 'function') {
    return seq.getCaptions(params && params.trackIndex);
  }
  if (!seq.captionTracks || seq.captionTracks.numTracks === 0) {
    return null;
  }
  var out = [];
  var wantIdx = params && params.trackIndex !== undefined ? Number(params.trackIndex) : -1;
  for (var t = 0; t < seq.captionTracks.numTracks; t++) {
    if (wantIdx >= 0 && t !== wantIdx) {
      continue;
    }
    var tr = seq.captionTracks[t];
    if (!tr || !tr.clips) {
      continue;
    }
    for (var c = 0; c < tr.clips.numItems; c++) {
      var cl = tr.clips[c];
      if (!cl) {
        continue;
      }
      var textVal = '';
      try {
        textVal = cl.captionText !== undefined ? String(cl.captionText) : String(cl.name || '');
      } catch (ignoreCap) {
        textVal = String(cl.name || '');
      }
      out.push({
        id: String(cl.nodeId || 'cap_' + t + '_' + c),
        startTicks: TX.toTickString(cl.start),
        endTicks: TX.toTickString(cl.end),
        text: textVal,
        trackIndex: t
      });
    }
  }
  return out;
};
