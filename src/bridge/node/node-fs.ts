// spec: ARCHITECTURE §6 (Node FileSystem adapter)
import * as fs from 'node:fs';
import * as path from 'node:path';
import { type FileSystem } from '../storage/types';

export function createNodeFileSystem(): FileSystem {
  return {
    async exists(p: string): Promise<boolean> {
      try {
        await fs.promises.access(p);
        return true;
      } catch {
        return false;
      }
    },
    readText: (p) => fs.promises.readFile(p, 'utf8'),
    readBinary: async (p) => new Uint8Array(await fs.promises.readFile(p)),
    async writeText(p: string, content: string): Promise<void> {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.writeFile(p, content, 'utf8');
    },
    async writeBinary(p: string, bytes: Uint8Array): Promise<void> {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.writeFile(p, bytes);
    },
    async mkdir(p: string): Promise<void> {
      await fs.promises.mkdir(p, { recursive: true });
    },
    async remove(p: string): Promise<void> {
      await fs.promises.rm(p, { recursive: true, force: true });
    },
    async listDir(p: string): Promise<string[]> {
      try {
        return await fs.promises.readdir(p);
      } catch {
        return [];
      }
    },
    async stat(p: string) {
      try {
        const st = await fs.promises.stat(p);
        return { size: st.size, mtimeMs: st.mtimeMs, isDirectory: st.isDirectory() };
      } catch {
        return null;
      }
    },
    join: (...segments) => path.join(...segments),
    dirname: (p) => path.dirname(p),
    basename: (p) => path.basename(p),
  };
}
