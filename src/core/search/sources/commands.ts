// spec: FEATURES §7.2 (Built-in Premiere & Texther command source)
import {
  BUILTIN_PREMIERE_COMMANDS,
  checkBuiltInCommandAvailable,
  resolveCommandTier,
  type BuiltInCommandSpec,
  type CommandAvailabilityEnv,
  type CommandImplTier,
} from '../data/premiere-commands';
import type { CommandContext, CommandDescriptor, CommandResult } from '../registry';

export type BuiltInCommandExecutor = (
  spec: BuiltInCommandSpec,
  tier: CommandImplTier,
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
) => Promise<CommandResult>;

export type BuiltInEnvProvider = (ctx: CommandContext) => CommandAvailabilityEnv;

export function buildPremiereCommandSource(
  getEnv: BuiltInEnvProvider,
  executor: BuiltInCommandExecutor,
): CommandDescriptor[] {
  return BUILTIN_PREMIERE_COMMANDS.map((spec): CommandDescriptor => ({
    id: spec.id,
    title: spec.title,
    ...(spec.subtitle !== undefined ? { subtitle: spec.subtitle } : {}),
    category: spec.category,
    keywords: spec.keywords,
    icon: spec.icon,
    target: spec.target,
    ...(spec.destructive !== undefined ? { destructive: spec.destructive } : {}),
    available(ctx) {
      return checkBuiltInCommandAvailable(spec, getEnv(ctx));
    },
    async run(args, ctx) {
      const env = getEnv(ctx);
      const tier = resolveCommandTier(spec, env);
      if (!tier) {
        return { ok: false, error: `No available execution tier for ${spec.id}` };
      }
      return executor(spec, tier, args, ctx);
    },
  }));
}
