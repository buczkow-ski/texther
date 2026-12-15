// spec: ARCHITECTURE §7.6, FEATURES §7.5, PLAN Phase 8 (Deep links parser, builder & destructive gating)
import { describe, expect, it } from 'vitest';
import { buildDeepLink } from '../../../src/core/deeplink/build';
import { parseDeepLink } from '../../../src/core/deeplink/parse';
import {
  evaluateDeepLinkGate,
  isDestructiveDeepLink,
  type DeepLinkRoute,
} from '../../../src/core/deeplink/routes';

describe('ARCHITECTURE §7.6 — Deep link parser, builder & gating', () => {
  const routes: [string, DeepLinkRoute][] = [
    [
      'texther://cmd/tx.clip.razorAll',
      { route: 'cmd', commandId: 'tx.clip.razorAll', args: {}, confirm: false },
    ],
    [
      'texther://macro/7f3c-1234',
      { route: 'macro', macroId: '7f3c-1234', confirm: false },
    ],
    [
      'texther://animation/move.slide-up?dir=in&frames=12',
      { route: 'animation', animationId: 'move.slide-up', dir: 'in', frames: 12 },
    ],
    [
      'texther://library/u:3fa2?at=playhead',
      { route: 'library', itemId: 'u:3fa2', at: 'playhead' },
    ],
    ['texther://tool/zoom', { route: 'tool', toolId: 'zoom' }],
    ['texther://searchbar?q=blur', { route: 'searchbar', query: 'blur' }],
    ['texther://paste-image', { route: 'paste-image' }],
    ['texther://timer/toggle', { route: 'timer', action: 'toggle' }],
  ];

  it.each(routes)('parses and round-trips %s', (url, expected) => {
    const parsed = parseDeepLink(url);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toEqual(expected);

    const rebuilt = buildDeepLink(parsed.value);
    const reparsed = parseDeepLink(rebuilt);
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) {
      expect(reparsed.value).toEqual(expected);
    }
  });

  it('handles percent-encoding, Polish Unicode, and rejects invalid links', () => {
    const pl = parseDeepLink('texther://searchbar?q=Rozmycie%20gaussowskie%20%C5%BC%C3%B3%C5%82%C4%87');
    expect(pl.ok && pl.value.route === 'searchbar' && pl.value.query).toBe('Rozmycie gaussowskie żółć');

    expect(parseDeepLink('file:///etc/passwd').ok).toBe(false);
    expect(parseDeepLink('texther://unknown/foo').ok).toBe(false);
    expect(parseDeepLink('texther://tool/nonexistent-tool').ok).toBe(false);
    expect(parseDeepLink('texther://timer/restart').ok).toBe(false);
    expect(parseDeepLink('texther://animation/move.pop?frames=0').ok).toBe(false);
    expect(parseDeepLink('texther://searchbar?q=%E0%A4%A').ok).toBe(false);
  });

  it('enforces confirm=1 and allowUnattended gating for destructive commands', () => {
    const noConfirm = parseDeepLink('texther://cmd/cut-silence.apply');
    expect(noConfirm.ok).toBe(true);
    if (!noConfirm.ok) return;
    expect(isDestructiveDeepLink(noConfirm.value)).toBe(true);
    expect(evaluateDeepLinkGate(noConfirm.value, { enabled: true, allowUnattended: true })).toEqual({
      allow: false,
      reason: 'MISSING_CONFIRM_PARAM',
    });

    const withConfirm = parseDeepLink('texther://cmd/censor.apply?confirm=1');
    expect(withConfirm.ok).toBe(true);
    if (!withConfirm.ok) return;
    expect(evaluateDeepLinkGate(withConfirm.value, { enabled: false, allowUnattended: true })).toEqual({
      allow: false,
      reason: 'DISABLED',
    });
    expect(evaluateDeepLinkGate(withConfirm.value, { enabled: true, allowUnattended: false })).toEqual({
      allow: true,
      needsConfirmationUi: true,
    });
    expect(evaluateDeepLinkGate(withConfirm.value, { enabled: true, allowUnattended: true })).toEqual({
      allow: true,
      needsConfirmationUi: false,
    });

    // Builder automatically appends confirm=1 for destructive commands
    const built = buildDeepLink(noConfirm.value);
    expect(built).toContain('confirm=1');
  });
});
