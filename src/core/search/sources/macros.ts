// spec: FEATURES §7.2 (Macros SearchBar source)
import type { TxMacro } from '../../macros/schema';
import type { CommandContext, CommandDescriptor, CommandResult } from '../registry';

export type MacroSourceExecutor = (
  macro: TxMacro,
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
) => Promise<CommandResult>;

export function buildMacrosSource(
  macros: readonly TxMacro[],
  executor: MacroSourceExecutor,
): CommandDescriptor[] {
  return macros.map((macro): CommandDescriptor => ({
    id: `macro:${macro.id}`,
    title: macro.name,
    subtitle:
      macro.description ??
      `Macro (${macro.steps.filter((s) => s.enabled).length} step${macro.steps.filter((s) => s.enabled).length === 1 ? '' : 's'})`,
    category: 'macro',
    keywords: ['macro', macro.name, ...(macro.description ? [macro.description] : [])],
    icon: macro.icon ?? 'zap',
    target: 'none',
    ...(macro.hotkey !== undefined ? { shortcut: macro.hotkey } : {}),
    run(args, ctx) {
      return executor(macro, args, ctx);
    },
  }));
}
