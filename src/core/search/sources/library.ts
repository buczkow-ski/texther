// spec: FEATURES §7.2 (Animations Library & User Library SearchBar source)
import type { LibraryItem } from '../../library/catalog';
import type { UserLibraryItem } from '../../library/user-index';
import type { CommandContext, CommandDescriptor, CommandResult } from '../registry';

export type LibraryInsertExecutor = (
  ref: { source: 'catalog'; item: LibraryItem } | { source: 'user'; item: UserLibraryItem },
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
) => Promise<CommandResult>;

export function buildLibrarySource(
  catalogItems: readonly LibraryItem[],
  userItems: readonly UserLibraryItem[],
  executor: LibraryInsertExecutor,
): CommandDescriptor[] {
  const fromCatalog: CommandDescriptor[] = catalogItems.map((item) => ({
    id: `library:${item.id}`,
    title: item.name,
    subtitle: `Library · ${item.category}`,
    category: 'library',
    keywords: [...item.tags, item.category, item.kind, item.aspect],
    icon: 'package',
    target: 'playhead',
    run(args, ctx) {
      return executor({ source: 'catalog', item }, args, ctx);
    },
  }));

  const fromUser: CommandDescriptor[] = userItems.map((item) => ({
    id: `library:u:${item.id}`,
    title: item.name,
    subtitle: `User Library · ${item.kind}`,
    category: 'library',
    keywords: [...item.tags, item.kind, 'user'],
    icon: 'folder',
    target: 'playhead',
    run(args, ctx) {
      return executor({ source: 'user', item }, args, ctx);
    },
  }));

  return [...fromCatalog, ...fromUser];
}
