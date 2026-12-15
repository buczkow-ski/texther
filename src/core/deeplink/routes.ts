// spec: ARCHITECTURE §7.6, FEATURES §7.5 (Deep link routes & destructive gating)
import type { ToolId } from '../model/ids';

export const DEEP_LINK_SCHEME = 'texther' as const;

export type TimerDeepLinkAction = 'start' | 'stop' | 'toggle';

export type DeepLinkRoute =
  | {
      route: 'cmd';
      commandId: string;
      args: Record<string, string>;
      confirm: boolean;
    }
  | {
      route: 'macro';
      macroId: string;
      confirm: boolean;
    }
  | {
      route: 'animation';
      animationId: string;
      dir?: 'in' | 'out' | 'both';
      frames?: number;
      intensity?: number;
      ease?: string;
    }
  | {
      route: 'library';
      itemId: string;
      at?: 'playhead';
      track?: number;
    }
  | {
      route: 'tool';
      toolId: ToolId;
    }
  | {
      route: 'searchbar';
      query?: string;
    }
  | {
      route: 'paste-image';
    }
  | {
      route: 'timer';
      action: TimerDeepLinkAction;
    };

export const DESTRUCTIVE_DEEP_LINK_COMMANDS = new Set<string>([
  'cut-silence.apply',
  'censor.apply',
  'tx.tool.cut-silence.apply',
  'tx.tool.censor.apply',
  'tx.clip.rippleDeleteAtPlayhead',
]);

export function isDestructiveDeepLink(link: DeepLinkRoute): boolean {
  if (link.route !== 'cmd') return false;
  return DESTRUCTIVE_DEEP_LINK_COMMANDS.has(link.commandId);
}

export type DeepLinkGateDecision =
  | { allow: true; needsConfirmationUi: boolean }
  | { allow: false; reason: 'DISABLED' | 'MISSING_CONFIRM_PARAM' };

/**
 * Evaluates ARCHITECTURE §7.6 gating rules:
 * - Deep links must be enabled in settings.
 * - Destructive commands require `confirm=1` in the query string, AND still ask
 *   in the UI unless `allowUnattended` is true.
 */
export function evaluateDeepLinkGate(
  link: DeepLinkRoute,
  settings: { enabled: boolean; allowUnattended: boolean },
): DeepLinkGateDecision {
  if (!settings.enabled) {
    return { allow: false, reason: 'DISABLED' };
  }
  if (isDestructiveDeepLink(link)) {
    if (link.route === 'cmd' && !link.confirm) {
      return { allow: false, reason: 'MISSING_CONFIRM_PARAM' };
    }
    return { allow: true, needsConfirmationUi: !settings.allowUnattended };
  }
  return { allow: true, needsConfirmationUi: false };
}
