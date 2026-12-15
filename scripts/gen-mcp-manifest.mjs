// spec: MCP_INTEGRATION §2, §8, PLAN Phase 19
// Generates dist/cep/mcp/tools.json directly from src/core/mcp/tools.ts (single source of truth).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS_ENTRY = resolve(ROOT, 'src/core/mcp/tools.ts');
const DEFAULT_OUT = resolve(ROOT, 'dist/cep/mcp/tools.json');

export async function generateMcpManifest() {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const version = typeof pkg.version === 'string' ? pkg.version : '0.1.0';

  const built = await esbuild.build({
    entryPoints: [TOOLS_ENTRY],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
  });

  const code = built.outputFiles?.[0]?.text;
  if (!code) {
    throw new Error('esbuild produced no output for src/core/mcp/tools.ts');
  }

  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  const mod = await import(dataUrl);
  if (typeof mod.buildMcpManifest !== 'function') {
    throw new Error('src/core/mcp/tools.ts does not export buildMcpManifest');
  }

  return mod.buildMcpManifest(version, 1);
}

export async function writeMcpManifest(outPath = DEFAULT_OUT, { check = false } = {}) {
  const manifest = await generateMcpManifest();
  const serialized = JSON.stringify(manifest, null, 2) + '\n';

  if (check) {
    let existing = '';
    try {
      existing = readFileSync(outPath, 'utf8');
    } catch {
      throw new Error(`Manifest missing at ${outPath}. Run "npm run mcp:manifest".`);
    }
    if (existing !== serialized) {
      throw new Error(`Manifest at ${outPath} is out of date. Run "npm run mcp:manifest".`);
    }
    return { manifest, outPath, upToDate: true };
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serialized, 'utf8');
  return { manifest, outPath, upToDate: true };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : DEFAULT_OUT;

  try {
    const { manifest } = await writeMcpManifest(outPath, { check });
    console.log(
      `gen-mcp-manifest: ${check ? 'OK (verified)' : 'wrote'} ${manifest.tools.length} tools, ` +
        `${manifest.resources.length} resources, ${manifest.resourceTemplates.length} templates, ` +
        `${manifest.prompts.length} prompts -> ${outPath}`,
    );
  } catch (err) {
    console.error(`gen-mcp-manifest: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
