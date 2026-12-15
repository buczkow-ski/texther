// spec: FEATURES §7.2 (Animations & Profiles SearchBar source)
import type { CommandContext, CommandDescriptor, CommandResult } from '../registry';

export interface AnimationSourceItem {
  id: string;
  name: string;
  category: string;
  kind: 'in' | 'out' | 'loop' | 'both' | 'profile';
}

export type AnimationApplyExecutor = (
  anim: AnimationSourceItem,
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
) => Promise<CommandResult>;

export function buildAnimationsSource(
  items: readonly AnimationSourceItem[],
  executor: AnimationApplyExecutor,
): CommandDescriptor[] {
  return items.map((item): CommandDescriptor => ({
    id: item.kind === 'profile' ? `profile:${item.id}` : `animation:${item.id}`,
    title: item.name,
    subtitle: item.kind === 'profile' ? 'Animation Profile' : `Animation · ${item.category}`,
    category: 'animation',
    keywords: [item.id, item.category, item.kind, 'animation'],
    icon: 'sparkles',
    target: 'selection',
    run(args, ctx) {
      return executor(item, args, ctx);
    },
  }));
}
