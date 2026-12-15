// spec: ARCHITECTURE §6
export interface KvFileStore {
  readJson<T>(rel: string, fallback: () => T): Promise<T>;
  writeJson<T>(rel: string, value: T): Promise<void>;
  update<T>(rel: string, fallback: () => T, mutate: (draft: T) => T | void): Promise<T>;
  list(relDir: string, ext?: string): Promise<string[]>;
  remove(rel: string): Promise<void>;
  watch?(rel: string, fn: () => void): () => void;
}

export interface FileSystem {
  exists(path: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<Uint8Array>;
  writeText(path: string, content: string): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  listDir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null>;
  join(...segments: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
}

export interface AppPaths {
  dataDir: string;
  modelsDir: string;
  cacheDir: string;
  logsDir: string;
  extensionRoot: string;
  projectMediaDir(projectPath: string | null, kind: string): string;
}
