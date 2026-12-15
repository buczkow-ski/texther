/* spec: ARCHITECTURE §3.4 — track.* handlers */
TX.handlers['track.setMute'] = function (params) {
  if (!params || params.trackIndex === undefined) {
    throw TX.err('BAD_PARAMS', 'trackType, trackIndex, and muted are required');
  }
  var seq = TX.findSequence(params.sequenceId);
  var tr = TX.resolveTrack(seq, params.trackType || 'audio', Number(params.trackIndex));
  if (typeof tr.setMute !== 'function') {
    throw TX.err('UNSUPPORTED', 'Track.setMute is not available');
  }
  tr.setMute(params.muted ? 1 : 0);
  return null;
};

TX.handlers['track.lockState'] = function (params) {
  var seq = TX.findSequence(params && params.sequenceId);
  var video = [];
  var audio = [];
  var i;
  if (seq.videoTracks) {
    for (i = 0; i < seq.videoTracks.numTracks; i++) {
      var vt = seq.videoTracks[i];
      video.push(vt && typeof vt.isLocked === 'function' ? !!vt.isLocked() : false);
    }
  }
  if (seq.audioTracks) {
    for (i = 0; i < seq.audioTracks.numTracks; i++) {
      var at = seq.audioTracks[i];
      audio.push(at && typeof at.isLocked === 'function' ? !!at.isLocked() : false);
    }
  }
  return { video: video, audio: audio };
};
