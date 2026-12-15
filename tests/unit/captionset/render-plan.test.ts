// spec: MCP_INTEGRATION §6.2, §6.3, PLAN Phase 6
import { describe, expect, it } from 'vitest';
import { createCaptionSet, type RenderState } from '../../../src/core/captionset/model';
import { applyOps } from '../../../src/core/captionset/ops';
import {
  formatCaptionClipName,
  planRender,
  resolveAutoTarget,
  snapshotSegment,
} from '../../../src/core/captionset/render-plan';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';

const FPS25 = STANDARD_FRAME_RATES['25']!;

function makeSet() {
  return createCaptionSet({
    id: 'cset_r1',
    name: 'Karaoke PL',
    projectKey: 'pk1',
    sequenceId: 'seq1',
    language: 'pl',
    target: 'mogrt',
    segments: [
      { id: 'seg_a', start: 0, end: 2, text: 'Pierwszy napis' },
      { id: 'seg_b', start: 2.2, end: 4, text: 'Drugi napis' },
      { id: 'seg_c', start: 4.2, end: 6, text: 'Trzeci napis' },
    ],
  });
}

describe('MCP_INTEGRATION §6.2 planRender (minimal diffs for mogrt, raster, caption-track)', () => {
  it('plans full create on first render and minimal single-clip update on 1-segment edit for mogrt', () => {
    const set = makeSet();
    const initialPlan = planRender(null, set, 'mogrt');
    expect(initialPlan.fullReRender).toBe(true);
    expect(initialPlan.ops).toHaveLength(3);
    expect(initialPlan.ops.every((o) => o.op === 'create_mogrt')).toBe(true);
    expect(formatCaptionClipName(set.name, 0)).toBe('TX Caption · Karaoke PL · 1');

    const prevRender: RenderState = {
      target: 'mogrt',
      trackIndex: 2,
      segmentClips: {
        seg_a: ['node_a'],
        seg_b: ['node_b'],
        seg_c: ['node_c'],
      },
      renderedRevision: set.revision,
      segmentSnapshots: initialPlan.nextSegmentSnapshots,
    };

    // Edit only seg_b text
    const edited = applyOps(
      set,
      [{ op: 'set_text', segmentId: 'seg_b', text: 'Poprawiony drugi napis' }],
      { frameRate: FPS25, sequenceDurationSec: 20 },
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    const diffPlan = planRender(prevRender, edited.value.set, 'mogrt');
    expect(diffPlan.fullReRender).toBe(false);
    expect(diffPlan.ops).toEqual([
      {
        op: 'update_mogrt_params',
        segmentId: 'seg_b',
        clipNodeIds: ['node_b'],
        text: 'Poprawiony drugi napis',
      },
    ]);
  });

  it('plans minimal single-clip replace/retime/delete for raster target', () => {
    const set = makeSet();
    const prevRender: RenderState = {
      target: 'raster',
      trackIndex: 1,
      segmentClips: {
        seg_a: ['r_a'],
        seg_b: ['r_b'],
        seg_c: ['r_c'],
      },
      renderedRevision: set.revision,
      segmentSnapshots: Object.fromEntries(set.segments.map((s) => [s.id, snapshotSegment(s)])),
    };

    // Edit seg_a text, retime seg_b, delete seg_c
    const edited = applyOps(
      set,
      [
        { op: 'set_text', segmentId: 'seg_a', text: 'Zmiana' },
        { op: 'set_timing', segmentId: 'seg_b', start: 2.4, end: 4.2 },
        { op: 'delete', segmentId: 'seg_c' },
      ],
      { frameRate: FPS25, sequenceDurationSec: 20 },
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    const plan = planRender(prevRender, edited.value.set, 'raster');
    expect(plan.fullReRender).toBe(false);
    expect(plan.ops.map((o) => `${o.op}:${'segmentId' in o ? o.segmentId : ''}`)).toEqual([
      'remove_clip:seg_c',
      'replace_raster:seg_a',
      'retime_clip:seg_b',
    ]);
  });

  it('plans full re-render for caption-track and warns when caps.captionsRemove is false', () => {
    const set = makeSet();
    const first = planRender(null, set, 'caption-track');
    expect(first.fullReRender).toBe(true);
    expect(first.ops).toEqual([{ op: 'create_caption_track', setName: 'Karaoke PL', segmentCount: 3 }]);

    const prevRender: RenderState = {
      target: 'caption-track',
      trackIndex: 0,
      segmentClips: {},
      renderedRevision: set.revision,
      segmentSnapshots: first.nextSegmentSnapshots,
    };

    // No change -> 0 ops
    expect(planRender(prevRender, set, 'caption-track').ops).toHaveLength(0);

    const edited = applyOps(
      set,
      [{ op: 'set_text', segmentId: 'seg_a', text: 'Nowy tekst' }],
      { frameRate: FPS25, sequenceDurationSec: 20 },
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    // Without captionsRemove capability -> warning emitted
    const planNoRemove = planRender(prevRender, edited.value.set, 'caption-track', {
      captionsRemove: false,
    });
    expect(planNoRemove.fullReRender).toBe(true);
    expect(planNoRemove.ops).toHaveLength(1);
    expect(planNoRemove.warnings[0]).toContain('Previous caption track V1 remains');

    // With captionsRemove capability -> removes old track cleanly, no warning
    const planWithRemove = planRender(prevRender, edited.value.set, 'caption-track', {
      captionsRemove: true,
    });
    expect(planWithRemove.warnings).toHaveLength(0);
    expect(planWithRemove.ops.map((o) => o.op)).toEqual([
      'remove_caption_track',
      'create_caption_track',
    ]);

    expect(resolveAutoTarget(true)).toBe('mogrt');
    expect(resolveAutoTarget(false)).toBe('raster');
  });
});
