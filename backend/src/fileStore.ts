// fileStore.ts
// Object storage behind a small interface: Supabase Storage in production,
// an in-memory map in the tests.

import type { SupabaseClient } from '@supabase/supabase-js';

export interface FileStore {
  put(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  /** Removes the files; missing ones are ignored. */
  remove(paths: string[]): Promise<void>;
  /** Every file under `prefix` (recursively). */
  list(prefix: string): Promise<string[]>;
  /** Temporary download link that saves the file as `downloadName`. */
  signedUrl(path: string, expiresInSeconds: number, downloadName: string): Promise<string>;
}

export function supabaseFileStore(client: SupabaseClient, bucket: string): FileStore {
  const storage = () => client.storage.from(bucket);
  const fail = (action: string, path: string, message: string): never => {
    throw new Error(`Storage: falha ao ${action} "${path}": ${message}`);
  };

  return {
    async put(path, bytes, contentType) {
      const { error } = await storage().upload(path, bytes, { contentType, upsert: true });
      if (error) fail('enviar', path, error.message);
    },
    async get(path) {
      const { data, error } = await storage().download(path);
      if (error || !data) return fail('baixar', path, error?.message ?? 'sem conteúdo');
      return new Uint8Array(await data.arrayBuffer());
    },
    async remove(paths) {
      for (let i = 0; i < paths.length; i += 100) {
        const slice = paths.slice(i, i + 100);
        const { error } = await storage().remove(slice);
        if (error) fail('apagar', slice[0], error.message);
      }
    },
    async list(prefix) {
      const found: string[] = [];
      const walk = async (folder: string): Promise<void> => {
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await storage().list(folder, { limit: 1000, offset });
          if (error) fail('listar', folder, error.message);
          const entries = data ?? [];
          for (const entry of entries) {
            const path = `${folder}/${entry.name}`;
            // Folders come back without an id.
            if (entry.id === null) await walk(path);
            else found.push(path);
          }
          if (entries.length < 1000) break;
        }
      };
      await walk(prefix.replace(/\/+$/, ''));
      return found;
    },
    async signedUrl(path, expiresInSeconds, downloadName) {
      const { data, error } = await storage().createSignedUrl(path, expiresInSeconds, { download: downloadName });
      if (error || !data) return fail('assinar o link de', path, error?.message ?? 'sem resposta');
      return data.signedUrl;
    },
  };
}

/** In-memory store (tests). */
export function memoryFileStore(): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(path, bytes) {
      files.set(path, new Uint8Array(bytes));
    },
    async get(path) {
      const bytes = files.get(path);
      if (!bytes) throw new Error(`Storage: arquivo inexistente "${path}"`);
      return bytes;
    },
    async remove(paths) {
      for (const path of paths) files.delete(path);
    },
    async list(prefix) {
      const base = prefix.replace(/\/+$/, '') + '/';
      return [...files.keys()].filter((path) => path.startsWith(base));
    },
    async signedUrl(path, _expires, downloadName) {
      return `memory://${path}?download=${encodeURIComponent(downloadName)}`;
    },
  };
}
