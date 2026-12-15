// spec: ARCHITECTURE §2, FEATURES §P.3 (CEP native file open/save dialogs)
export interface FileDialogApi {
  openFile(opts: { title: string; extensions?: string[]; allowMultiple?: boolean }): Promise<string[]>;
  saveFile(opts: { title: string; defaultName?: string; extensions?: string[] }): Promise<string | null>;
}

function normalizeExtensions(extensions?: string[]): string[] | undefined {
  if (!extensions || extensions.length === 0) return undefined;
  const cleaned = extensions
    .map((ext) => ext.trim().replace(/^\.+/, ''))
    .filter((ext) => ext.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function createCepDialogs(): FileDialogApi {
  return {
    async openFile(opts) {
      const cep = (
        globalThis as unknown as {
          cep?: {
            fs?: {
              showOpenDialog(
                multi: boolean,
                chooseDir: boolean,
                title: string,
                initial: string,
                types?: string[],
              ): { err?: number; data?: string[] };
            };
          };
        }
      ).cep;
      if (cep?.fs?.showOpenDialog) {
        const types = normalizeExtensions(opts.extensions);
        const res = cep.fs.showOpenDialog(
          opts.allowMultiple ?? false,
          false,
          opts.title,
          '',
          types,
        );
        if (res && res.err === 0 && Array.isArray(res.data)) {
          return res.data;
        }
        return [];
      }
      return [];
    },
    async saveFile(opts) {
      const cep = (
        globalThis as unknown as {
          cep?: {
            fs?: {
              showSaveDialogEx(
                title: string,
                initial: string,
                types?: string[],
                defaultName?: string,
              ): { err?: number; data?: string };
            };
          };
        }
      ).cep;
      if (cep?.fs?.showSaveDialogEx) {
        const types = normalizeExtensions(opts.extensions);
        const res = cep.fs.showSaveDialogEx(
          opts.title,
          '',
          types,
          opts.defaultName ?? '',
        );
        if (res && res.err === 0 && typeof res.data === 'string' && res.data.length > 0) {
          return res.data;
        }
        return null;
      }
      return null;
    },
  };
}
