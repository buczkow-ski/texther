// spec: FEATURES §7.2 (Built-in Premiere & Texther command catalogue)
import type { SearchCategory } from '../../model/ids';

export type CommandImplTier = 'jsx' | 'cs' | 'kys';
export type CommandTarget = 'none' | 'selection' | 'playhead' | 'sequence';

export interface BuiltInCommandSpec {
  id: string;
  title: string;
  subtitle?: string;
  category: Extract<SearchCategory, 'premiere' | 'texther'>;
  keywords: readonly string[];
  icon: string;
  target: CommandTarget;
  tiers: readonly CommandImplTier[];
  requiresQe?: boolean;
  defaultKysName?: string;
  destructive?: boolean;
}

export interface CommandAvailabilityEnv {
  hasProject: boolean;
  hasSequence: boolean;
  hasSelection: boolean;
  qe: boolean;
  controlSurface: boolean;
  helperReady: boolean;
}

export const BUILTIN_PREMIERE_COMMANDS: readonly BuiltInCommandSpec[] = [
  // Clip commands
  {
    id: 'tx.clip.razorAll',
    title: 'Razor All Tracks at Playhead',
    subtitle: 'Cut every unlocked track at playhead',
    category: 'premiere',
    keywords: ['cut', 'split', 'razor', 'blade', 'all tracks', 'playhead'],
    icon: 'scissors',
    target: 'playhead',
    tiers: ['jsx'],
    requiresQe: true,
  },
  {
    id: 'tx.clip.razorSelected',
    title: 'Razor Selected Clips at Playhead',
    category: 'premiere',
    keywords: ['cut', 'split', 'razor', 'selected'],
    icon: 'scissors',
    target: 'selection',
    tiers: ['jsx'],
    requiresQe: true,
  },
  {
    id: 'tx.clip.rippleDeleteAtPlayhead',
    title: 'Ripple Delete at Playhead',
    category: 'premiere',
    keywords: ['ripple', 'delete', 'remove', 'gap', 'playhead'],
    icon: 'trash',
    target: 'playhead',
    tiers: ['jsx'],
    requiresQe: true,
  },
  {
    id: 'tx.clip.toggleEnable',
    title: 'Toggle Clip Enable',
    subtitle: 'Enable or disable selected clips',
    category: 'premiere',
    keywords: ['enable', 'disable', 'mute', 'toggle', 'visibility'],
    icon: 'eye',
    target: 'selection',
    tiers: ['jsx'],
  },
  {
    id: 'tx.clip.unlink',
    title: 'Unlink Audio and Video',
    category: 'premiere',
    keywords: ['unlink', 'separate', 'audio', 'video'],
    icon: 'unlink',
    target: 'selection',
    tiers: ['kys'],
    defaultKysName: 'cmd.clip.unlink',
  },
  {
    id: 'tx.clip.link',
    title: 'Link Audio and Video',
    category: 'premiere',
    keywords: ['link', 'join', 'audio', 'video'],
    icon: 'link',
    target: 'selection',
    tiers: ['kys'],
    defaultKysName: 'cmd.clip.link',
  },
  {
    id: 'tx.clip.nest',
    title: 'Nest Selected Clips',
    category: 'premiere',
    keywords: ['nest', 'precompose', 'sequence', 'group'],
    icon: 'layers',
    target: 'selection',
    tiers: ['cs', 'kys'],
    defaultKysName: 'cmd.clip.nest',
  },
  {
    id: 'tx.clip.scaleToFrame',
    title: 'Scale to Frame Size (Fit)',
    category: 'premiere',
    keywords: ['scale', 'fit', 'frame', 'motion', 'resize'],
    icon: 'maximize',
    target: 'selection',
    tiers: ['jsx'],
  },
  {
    id: 'tx.clip.fillFrame',
    title: 'Fill Frame Size',
    category: 'premiere',
    keywords: ['scale', 'fill', 'crop', 'frame', 'motion'],
    icon: 'maximize',
    target: 'selection',
    tiers: ['jsx'],
  },
  {
    id: 'tx.clip.resetMotion',
    title: 'Reset Motion',
    subtitle: 'Reset position, scale, rotation, anchor',
    category: 'premiere',
    keywords: ['reset', 'motion', 'transform', 'clear'],
    icon: 'rotate-ccw',
    target: 'selection',
    tiers: ['jsx'],
  },
  {
    id: 'tx.clip.addDefaultVideoTransition',
    title: 'Apply Default Video Transition',
    category: 'premiere',
    keywords: ['transition', 'cross dissolve', 'video', 'default'],
    icon: 'blend',
    target: 'selection',
    tiers: ['kys'],
    defaultKysName: 'cmd.transition.defaultVideo',
  },
  {
    id: 'tx.clip.addDefaultAudioTransition',
    title: 'Apply Default Audio Transition',
    category: 'premiere',
    keywords: ['transition', 'constant power', 'audio', 'default'],
    icon: 'volume',
    target: 'selection',
    tiers: ['kys'],
    defaultKysName: 'cmd.transition.defaultAudio',
  },
  {
    id: 'tx.clip.speedDuration',
    title: 'Speed / Duration Dialog',
    category: 'premiere',
    keywords: ['speed', 'duration', 'slow motion', 'fast', 'reverse'],
    icon: 'gauge',
    target: 'selection',
    tiers: ['kys'],
    defaultKysName: 'cmd.clip.speedDuration',
  },
  {
    id: 'tx.clip.selectAtPlayhead',
    title: 'Select Clips at Playhead',
    category: 'premiere',
    keywords: ['select', 'playhead', 'clips'],
    icon: 'mouse-pointer',
    target: 'playhead',
    tiers: ['jsx'],
  },
  {
    id: 'tx.clip.duplicateUp',
    title: 'Duplicate Clip to Track Above',
    category: 'premiere',
    keywords: ['duplicate', 'copy', 'track above', 'stack'],
    icon: 'copy',
    target: 'selection',
    tiers: ['jsx'],
  },

  // Marker commands
  {
    id: 'tx.marker.add',
    title: 'Add Marker at Playhead',
    category: 'premiere',
    keywords: ['marker', 'add', 'flag', 'playhead'],
    icon: 'bookmark',
    target: 'playhead',
    tiers: ['jsx'],
  },
  {
    id: 'tx.marker.addWithNote',
    title: 'Add Marker with Note',
    category: 'premiere',
    keywords: ['marker', 'note', 'comment', 'add'],
    icon: 'bookmark-plus',
    target: 'playhead',
    tiers: ['jsx'],
  },

  // Sequence commands
  {
    id: 'tx.seq.setInAtPlayhead',
    title: 'Mark In at Playhead',
    category: 'premiere',
    keywords: ['in', 'mark in', 'range', 'start'],
    icon: 'bracket-left',
    target: 'playhead',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.setOutAtPlayhead',
    title: 'Mark Out at Playhead',
    category: 'premiere',
    keywords: ['out', 'mark out', 'range', 'end'],
    icon: 'bracket-right',
    target: 'playhead',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.clearInOut',
    title: 'Clear In and Out',
    category: 'premiere',
    keywords: ['clear', 'in', 'out', 'range'],
    icon: 'x',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.goToIn',
    title: 'Go to In Point',
    category: 'premiere',
    keywords: ['jump', 'goto', 'in', 'playhead'],
    icon: 'skip-back',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.goToOut',
    title: 'Go to Out Point',
    category: 'premiere',
    keywords: ['jump', 'goto', 'out', 'playhead'],
    icon: 'skip-forward',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.nextEdit',
    title: 'Go to Next Edit Point',
    category: 'premiere',
    keywords: ['next', 'edit', 'cut', 'jump', 'playhead'],
    icon: 'chevron-right',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.prevEdit',
    title: 'Go to Previous Edit Point',
    category: 'premiere',
    keywords: ['previous', 'prev', 'edit', 'cut', 'jump'],
    icon: 'chevron-left',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.duplicate',
    title: 'Duplicate Sequence',
    category: 'premiere',
    keywords: ['duplicate', 'clone', 'copy', 'sequence', 'backup'],
    icon: 'copy',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.seq.renderInOut',
    title: 'Render In to Out',
    category: 'premiere',
    keywords: ['render', 'preview', 'in', 'out'],
    icon: 'play',
    target: 'sequence',
    tiers: ['kys'],
    defaultKysName: 'cmd.sequence.renderInOut',
  },
  {
    id: 'tx.seq.exportFrame',
    title: 'Export Frame (PNG)',
    subtitle: 'Saves frame into Texther Media/Frames',
    category: 'premiere',
    keywords: ['export', 'frame', 'snapshot', 'still', 'png', 'screenshot'],
    icon: 'camera',
    target: 'playhead',
    tiers: ['jsx'],
    requiresQe: true,
  },
  {
    id: 'tx.seq.addVideoTrack',
    title: 'Add Video Track',
    category: 'premiere',
    keywords: ['add', 'new', 'video', 'track'],
    icon: 'plus',
    target: 'sequence',
    tiers: ['jsx'],
    requiresQe: true,
  },
  {
    id: 'tx.seq.addAudioTrack',
    title: 'Add Audio Track',
    category: 'premiere',
    keywords: ['add', 'new', 'audio', 'track'],
    icon: 'plus',
    target: 'sequence',
    tiers: ['jsx'],
    requiresQe: true,
  },
  {
    id: 'tx.seq.toggleTrackLockAll',
    title: 'Toggle All Track Locks',
    category: 'premiere',
    keywords: ['lock', 'unlock', 'tracks', 'all'],
    icon: 'lock',
    target: 'sequence',
    tiers: ['kys'],
    defaultKysName: 'cmd.sequence.toggleTrackLockAll',
  },

  // Project & App commands
  {
    id: 'tx.project.save',
    title: 'Save Project',
    category: 'premiere',
    keywords: ['save', 'project', 'prproj'],
    icon: 'save',
    target: 'none',
    tiers: ['jsx'],
  },
  {
    id: 'tx.project.newBin',
    title: 'New Bin',
    category: 'premiere',
    keywords: ['bin', 'folder', 'new', 'project'],
    icon: 'folder-plus',
    target: 'none',
    tiers: ['jsx'],
  },
  {
    id: 'tx.app.openTexther',
    title: 'Open Texther Panel',
    category: 'texther',
    keywords: ['texther', 'panel', 'open', 'focus'],
    icon: 'sparkles',
    target: 'none',
    tiers: ['jsx'],
  },

  // Texther Tool Action commands
  {
    id: 'tx.tool.cut-silence.analyze',
    title: 'Cut Silence: Analyze Sequence',
    category: 'texther',
    keywords: ['silence', 'analyze', 'jump cut', 'dead air'],
    icon: 'waveform',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.cut-silence.apply',
    title: 'Cut Silence: Apply Cuts',
    category: 'texther',
    keywords: ['silence', 'apply', 'cut', 'ripple'],
    icon: 'scissors',
    target: 'sequence',
    tiers: ['jsx'],
    destructive: true,
  },
  {
    id: 'tx.tool.censor.apply',
    title: 'Auto Censor: Apply Censorship',
    category: 'texther',
    keywords: ['censor', 'beep', 'profanity', 'bleep'],
    icon: 'shield',
    target: 'sequence',
    tiers: ['jsx'],
    destructive: true,
  },
  {
    id: 'tx.tool.paste-image.run',
    title: 'Paste Image from Clipboard',
    category: 'texther',
    keywords: ['paste', 'image', 'clipboard', 'png', 'screenshot'],
    icon: 'image',
    target: 'playhead',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.timer.toggle',
    title: 'Timer: Start / Pause',
    category: 'texther',
    keywords: ['timer', 'track', 'time', 'toggle', 'pause', 'start'],
    icon: 'clock',
    target: 'none',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.zoom.applyLast',
    title: 'Zoom: Apply Last Settings',
    category: 'texther',
    keywords: ['zoom', 'punch in', 'sfx', 'last'],
    icon: 'zoom-in',
    target: 'selection',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.animator.open',
    title: 'Open Animator Window',
    category: 'texther',
    keywords: ['animator', 'ease', 'ramp', 'anchor', 'transform'],
    icon: 'sliders',
    target: 'none',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.transcribe.run',
    title: 'Transcribe Active Sequence',
    category: 'texther',
    keywords: ['transcribe', 'captions', 'subtitles', 'whisper', 'stt'],
    icon: 'captions',
    target: 'sequence',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.notes.addAtPlayhead',
    title: 'Notes: Add Note at Playhead',
    category: 'texther',
    keywords: ['note', 'marker', 'comment', 'playhead'],
    icon: 'sticky-note',
    target: 'playhead',
    tiers: ['jsx'],
  },
  {
    id: 'tx.tool.scanner.run',
    title: 'Scanner: Run Pre-Export QA Scan',
    category: 'texther',
    keywords: ['scanner', 'qa', 'check', 'gaps', 'offline', 'warp'],
    icon: 'search-check',
    target: 'sequence',
    tiers: ['jsx'],
  },
] as const;

export function resolveCommandTier(
  cmd: BuiltInCommandSpec,
  env: CommandAvailabilityEnv,
): CommandImplTier | null {
  for (const tier of cmd.tiers) {
    if (tier === 'jsx') {
      if (cmd.requiresQe && !env.qe) continue;
      return 'jsx';
    }
    if (tier === 'cs' && env.controlSurface) return 'cs';
    if (tier === 'kys' && env.helperReady) return 'kys';
  }
  return null;
}

export function checkBuiltInCommandAvailable(
  cmd: BuiltInCommandSpec,
  env: CommandAvailabilityEnv,
): true | string {
  if (cmd.target !== 'none' && !env.hasProject) {
    return 'No project is open';
  }
  if ((cmd.target === 'sequence' || cmd.target === 'playhead' || cmd.target === 'selection') && !env.hasSequence) {
    return 'No active sequence';
  }
  if (cmd.target === 'selection' && !env.hasSelection) {
    return 'Select at least one clip';
  }
  const tier = resolveCommandTier(cmd, env);
  if (!tier) {
    if (cmd.requiresQe && !env.qe) return 'QE DOM is unavailable in this Premiere build';
    if (cmd.tiers.includes('kys') && !env.helperReady) return 'TextherHelper is required for keystroke commands';
    return 'No execution tier available';
  }
  return true;
}
