// spec: ARCHITECTURE §8.1 (in-memory filesystem shared by mock Premiere DOM and MockHelper)
import { type FileSystem } from '../../storage/types';

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '') || '/';
}

export class MemoryFileSystem implements FileSystem {
  private readonly files = new Map<string, { data: Uint8Array; mtimeMs: number }>();
  private readonly dirs = new Set<string>(['/']);

  async exists(p: string): Promise<boolean> {
    const n = normPath(p);
    return this.files.has(n) || this.dirs.has(n);
  }

  existsSync(p: string): boolean {
    const n = normPath(p);
    return this.files.has(n) || this.dirs.has(n);
  }

  async readText(p: string): Promise<string> {
    const entry = this.files.get(normPath(p));
    if (!entry) throw new Error(`ENOENT: ${p}`);
    return new TextDecoder().decode(entry.data);
  }

  readTextSync(p: string): string {
    const entry = this.files.get(normPath(p));
    if (!entry) throw new Error(`ENOENT: ${p}`);
    return new TextDecoder().decode(entry.data);
  }

  async readBinary(p: string): Promise<Uint8Array> {
    const entry = this.files.get(normPath(p));
    if (!entry) throw new Error(`ENOENT: ${p}`);
    return new Uint8Array(entry.data);
  }

  async writeText(p: string, content: string): Promise<void> {
    this.writeBinarySync(p, new TextEncoder().encode(content));
  }

  writeTextSync(p: string, content: string): void {
    this.writeBinarySync(p, new TextEncoder().encode(content));
  }

  async writeBinary(p: string, bytes: Uint8Array): Promise<void> {
    this.writeBinarySync(p, bytes);
  }

  writeBinarySync(p: string, bytes: Uint8Array): void {
    const n = normPath(p);
    this.ensureParentDirs(n);
    this.files.set(n, { data: new Uint8Array(bytes), mtimeMs: Date.now() });
  }

  private ensureParentDirs(filePath: string): void {
    const parts = filePath.split('/').filter(Boolean);
    let acc = '';
    for (let i = 0; i < parts.length - 1; i++) {
      acc += '/' + parts[i];
      this.dirs.add(acc);
    }
  }

  async mkdir(p: string): Promise<void> {
    const n = normPath(p);
    this.ensureParentDirs(n + '/x');
    this.dirs.add(n);
  }

  async remove(p: string): Promise<void> {
    const n = normPath(p);
    this.files.delete(n);
    this.dirs.delete(n);
    for (const k of [...this.files.keys()]) {
      if (k.startsWith(n + '/')) this.files.delete(k);
    }
  }

  async listDir(p: string): Promise<string[]> {
    const n = normPath(p);
    const prefix = n === '/' ? '/' : n + '/';
    const names = new Set<string>();
    for (const k of this.files.keys()) {
      if (k.startsWith(prefix)) {
        const rest = k.slice(prefix.length);
        const first = rest.split('/')[0];
        if (first) names.add(first);
      }
    }
    for (const d of this.dirs) {
      if (d.startsWith(prefix)) {
        const rest = d.slice(prefix.length);
        const first = rest.split('/')[0];
        if (first) names.add(first);
      }
    }
    return [...names].sort();
  }

  async stat(p: string) {
    const n = normPath(p);
    const f = this.files.get(n);
    if (f) return { size: f.data.length, mtimeMs: f.mtimeMs, isDirectory: false };
    if (this.dirs.has(n)) return { size: 0, mtimeMs: Date.now(), isDirectory: true };
    return null;
  }

  join(...segments: string[]): string {
    return normPath(segments.filter(Boolean).join('/'));
  }

  dirname(p: string): string {
    const n = normPath(p);
    const idx = n.lastIndexOf('/');
    return idx <= 0 ? '/' : n.slice(0, idx);
  }

  basename(p: string): string {
    const n = normPath(p);
    const idx = n.lastIndexOf('/');
    return idx === -1 ? n : n.slice(idx + 1);
  }

  listAllFiles(): string[] {
    return [...this.files.keys()].sort();
  }
}
