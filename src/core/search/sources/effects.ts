// spec: FEATURES §7.2 (Effects & Transitions SearchBar source)
import type { SearchCategory } from '../../model/ids';
import type { CommandContext, CommandDescriptor, CommandResult } from '../registry';

export interface EffectSourceItem {
  kind: 'video' | 'audio' | 'videoTransition' | 'audioTransition';
  displayName: string;
  matchName: string;
  category?: string;
}

export type EffectApplyExecutor = (
  effect: EffectSourceItem,
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
) => Promise<CommandResult>;

function mapEffectCategory(kind: EffectSourceItem['kind']): SearchCategory {
  switch (kind) {
    case 'video':
      return 'videoEffect';
    case 'audio':
      return 'audioEffect';
    case 'videoTransition':
      return 'videoTransition';
    case 'audioTransition':
      return 'audioTransition';
  }
}

export function buildEffectCommandId(item: Pick<EffectSourceItem, 'kind' | 'matchName' | 'displayName'>): string {
  const key = item.matchName || item.displayName;
  return `effect:${item.kind}:${key}`;
}

export function buildEffectsSource(
  items: readonly EffectSourceItem[],
  executor: EffectApplyExecutor,
): CommandDescriptor[] {
  return items.map((item): CommandDescriptor => {
    const isTransition = item.kind === 'videoTransition' || item.kind === 'audioTransition';
    const subtitle = item.category
      ? `${isTransition ? 'Transition' : 'Effect'} · ${item.category}`
      : isTransition
        ? 'Transition'
        : 'Effect';
    return {
      id: buildEffectCommandId(item),
      title: item.displayName,
      subtitle,
      category: mapEffectCategory(item.kind),
      keywords: [item.matchName, ...(item.category ? [item.category] : []), item.kind],
      icon: isTransition ? 'blend' : item.kind === 'audio' ? 'volume' : 'sparkles',
      target: isTransition ? 'playhead' : 'selection',
      run(args, ctx) {
        return executor(item, args, ctx);
      },
    };
  });
}
