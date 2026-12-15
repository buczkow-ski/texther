// spec: FEATURES §7.2 (.prfpset preset parser & SearchBar source)
import type { CommandContext, CommandDescriptor, CommandResult } from '../registry';

export interface ParsedPresetParam {
  name: string;
  value: number | string | boolean;
}

export interface ParsedPresetEffect {
  matchName: string;
  displayName?: string;
  params: ParsedPresetParam[];
}

export interface ParsedPrfpsetPreset {
  id: string;
  name: string;
  description?: string;
  effects: ParsedPresetEffect[];
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Lightweight best-effort parser for Premiere Pro's `Effect Presets and Custom Items.prfpset` XML.
 */
export function parsePrfpsetXml(xml: string): ParsedPrfpsetPreset[] {
  const presets: ParsedPrfpsetPreset[] = [];
  const itemRe = /<BinProjectItem\b[^>]*>([\s\S]*?)<\/BinProjectItem>|<FilterPreset\b[^>]*>([\s\S]*?)<\/FilterPreset>/g;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = itemRe.exec(xml)) !== null) {
    const body = m[1] ?? m[2] ?? '';
    const nameMatch = body.match(/<Name>([\s\S]*?)<\/Name>/);
    const rawName = nameMatch?.[1]?.trim();
    if (!rawName) continue;
    const name = decodeXml(rawName);

    const descMatch = body.match(/<Description>([\s\S]*?)<\/Description>/);
    const description = descMatch?.[1] ? decodeXml(descMatch[1].trim()) : undefined;

    const effects: ParsedPresetEffect[] = [];
    const matchNameRe = /<MatchName>([\s\S]*?)<\/MatchName>/g;
    let em: RegExpExecArray | null;
    while ((em = matchNameRe.exec(body)) !== null) {
      const mn = em[1]?.trim();
      if (mn) {
        effects.push({ matchName: decodeXml(mn), params: [] });
      }
    }

    idx += 1;
    presets.push({
      id: `preset:${idx}:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name,
      ...(description ? { description } : {}),
      effects,
    });
  }

  return presets;
}

export type PresetApplyExecutor = (
  preset: ParsedPrfpsetPreset,
  args: Record<string, unknown> | undefined,
  ctx: CommandContext,
) => Promise<CommandResult>;

export function buildPresetsSource(
  presets: readonly ParsedPrfpsetPreset[],
  executor: PresetApplyExecutor,
): CommandDescriptor[] {
  return presets.map((preset): CommandDescriptor => ({
    id: preset.id,
    title: preset.name,
    subtitle: preset.description ?? `Preset (${preset.effects.length} effect${preset.effects.length === 1 ? '' : 's'})`,
    category: 'preset',
    keywords: ['preset', ...preset.effects.map((e) => e.matchName)],
    icon: 'sliders',
    target: 'selection',
    run(args, ctx) {
      return executor(preset, args, ctx);
    },
  }));
}
