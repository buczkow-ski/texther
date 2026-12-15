/* spec: ARCHITECTURE §3.4 — effect.*, transition.* handlers (QE guarded) */
TX.handlers['effect.list'] = function (params) {
  if (!params || !params.kind) {
    throw TX.err('BAD_PARAMS', 'kind is required');
  }
  if (!TX.enableQE()) {
    throw TX.err('QE_UNAVAILABLE', 'QE DOM is unavailable for effect.list');
  }
  var raw = [];
  if (params.kind === 'video' && typeof qe.project.getVideoEffectList === 'function') {
    raw = qe.project.getVideoEffectList() || [];
  } else if (params.kind === 'audio' && typeof qe.project.getAudioEffectList === 'function') {
    raw = qe.project.getAudioEffectList() || [];
  } else if (params.kind === 'videoTransition' && typeof qe.project.getVideoTransitionList === 'function') {
    raw = qe.project.getVideoTransitionList() || [];
  } else if (params.kind === 'audioTransition' && typeof qe.project.getAudioTransitionList === 'function') {
    raw = qe.project.getAudioTransitionList() || [];
  }
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var name = String(raw[i]);
    out.push({
      kind: params.kind,
      displayName: name,
      matchName: name
    });
  }
  return out;
};

TX.handlers['effect.add'] = function (params) {
  if (!params || !params.clips || !params.effect) {
    throw TX.err('BAD_PARAMS', 'clips and effect are required');
  }
  if (!TX.enableQE()) {
    throw TX.err('QE_UNAVAILABLE', 'QE DOM is unavailable for effect.add');
  }
  var added = [];
  var isAudio = params.effect.kind === 'audio';
  var fxObj = isAudio
    ? qe.project.getAudioEffectByName(params.effect.displayName)
    : qe.project.getVideoEffectByName(params.effect.displayName);
  if (!fxObj || !fxObj.name) {
    throw TX.err('NOT_FOUND', 'Effect not found: ' + params.effect.displayName);
  }
  for (var i = 0; i < params.clips.length; i++) {
    var r = TX.resolveClip(params.clips[i]);
    TX.assertTrackUnlocked(r.track);
    TX.ensureActiveSequence(r.seq);
    var qseq = qe.project.getActiveSequence();
    if (!qseq) {
      throw TX.err('NO_SEQUENCE', 'No active QE sequence');
    }
    var tpf = r.seq.timebase ? Number(r.seq.timebase) : 10160640000;
    var qTrack = isAudio ? qseq.getAudioTrackAt(r.trackIndex) : qseq.getVideoTrackAt(r.trackIndex);
    var qItem = TX.qeFindClipItem(qTrack, r.clip, tpf, r.clipIndex);
    if (!qItem) {
      continue;
    }
    if (isAudio && typeof qItem.addAudioEffect === 'function') {
      qItem.addAudioEffect(fxObj);
    } else if (!isAudio && typeof qItem.addVideoEffect === 'function') {
      qItem.addVideoEffect(fxObj);
    }
    var newIdx = r.clip.components ? Math.max(0, r.clip.components.numItems - 1) : 0;
    added.push({
      sequenceId: String(r.seq.sequenceID),
      trackType: r.clip.trackType || params.clips[i].trackType,
      trackIndex: r.trackIndex,
      clipIndex: r.clipIndex,
      nodeId: String(r.clip.nodeId),
      componentIndex: newIdx,
      matchName: String(params.effect.matchName || params.effect.displayName)
    });
  }
  return added;
};

TX.handlers['transition.add'] = function (params) {
  if (!params || !params.clip || !params.transition) {
    throw TX.err('BAD_PARAMS', 'clip and transition are required');
  }
  if (!TX.enableQE()) {
    throw TX.err('QE_UNAVAILABLE', 'QE DOM is unavailable for transition.add');
  }
  var r = TX.resolveClip(params.clip);
  TX.assertTrackUnlocked(r.track);
  TX.ensureActiveSequence(r.seq);
  var qseq = qe.project.getActiveSequence();
  if (!qseq) {
    throw TX.err('NO_SEQUENCE', 'No active QE sequence');
  }
  var isAudio = params.transition.kind === 'audioTransition';
  var trObj = isAudio
    ? qe.project.getAudioTransitionByName(params.transition.displayName)
    : qe.project.getVideoTransitionByName(params.transition.displayName);
  if (!trObj || !trObj.name) {
    throw TX.err('NOT_FOUND', 'Transition not found: ' + params.transition.displayName);
  }
  var tpf = r.seq.timebase ? Number(r.seq.timebase) : 10160640000;
  var qTrack = isAudio ? qseq.getAudioTrackAt(r.trackIndex) : qseq.getVideoTrackAt(r.trackIndex);
  var qItem = TX.qeFindClipItem(qTrack, r.clip, tpf, r.clipIndex);
  if (!qItem || typeof qItem.addTransition !== 'function') {
    throw TX.err('UNSUPPORTED', 'addTransition is unavailable');
  }
  var durTc = TX.ticksToTimecode(String(params.durationTicks || '0'), r.seq, false);
  var at = params.at || 'start';
  if (at === 'start' || at === 'both') {
    qItem.addTransition(trObj, true, durTc);
  }
  if (at === 'end' || at === 'both') {
    qItem.addTransition(trObj, false, durTc);
  }
  return null;
};
