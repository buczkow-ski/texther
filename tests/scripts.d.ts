declare module '*/scripts/check-boundaries.mjs' {
  export function checkAllBoundaries(rootDir?: string): string[];
  export function checkFileBoundaries(relPath: string, code: string): string[];
  export function extractImports(code: string): string[];
}

declare module '*/scripts/check-es3.mjs' {
  export function validateEs3Source(code: string, label?: string): string[];
  export function checkAllJsx(rootDir?: string): string[];
}

declare module '*/scripts/check-css-tokens.mjs' {
  export function checkCssTokens(rootDir?: string): string[];
}

declare module '*/scripts/check-i18n.mjs' {
  export function validateI18nCatalogs(
    en: Record<string, string>,
    pl: Record<string, string>,
  ): string[];
  export function checkI18nFiles(rootDir?: string): string[];
}

declare module '*/scripts/mock-helper-server.mjs' {
  export function createMockHelperServer(opts?: {
    token?: string;
    jobStepDelayMs?: number;
    resultTtlMs?: number;
    maxLru?: number;
  }): {
    token: string;
    listen(port?: number): Promise<{ port: number; token: string }>;
    close(): Promise<void>;
  };
}
