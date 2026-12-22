// templates/seed.ts
// Initial load of the templates (M6, docs/templates/design.md §14):
//   1. built-in font files (backend/design/fonts) → bucket template-assets,
//      at the paths the migration registered (the browser loads them from
//      there; the API reads the local copies);
//   2. template.pdf → background asset;
//   3. "Certificado padrão Multiverso" with version 1 published;
//   4. linked to every course that has no template yet.
// Safe to run again: whatever exists is kept (an edited default template
// isn't overwritten; courses that chose another template keep it).
//
// Usage (needs DATABASE_URL and the Supabase keys in backend/.env):
//   pnpm --filter backend seed:templates

import fs from 'fs';
import path from 'path';
import { audit } from '../audit';
import { createPostgresDb, type Db } from '../db';
import type { FileStore } from '../fileStore';
import { supabaseFileStore } from '../fileStore';
import { createServiceClient } from '../supabase';
import { buildDefaultDocument, DEFAULT_TEMPLATE_NAME } from './defaultTemplate';
import { BUILTIN_FONT_DIR, LEGACY_BACKGROUND_FILE } from './resources';
import { uploadAsset } from './uploads';

export interface TemplateSeedResult {
  fontsUploaded: number;
  templateCreated: boolean;
  coursesLinked: number;
}

export async function seedTemplates(db: Db, store: FileStore): Promise<TemplateSeedResult> {
  // 1. Built-in font files
  let fontsUploaded = 0;
  const builtin = await db.query<Record<string, string | null>>(
    `select regular_path, bold_path, italic_path, bold_italic_path from public.fonts where source = 'builtin'`
  );
  const present = new Set(await store.list('fonts/builtin'));
  for (const row of builtin) {
    for (const storagePath of Object.values(row)) {
      if (!storagePath || present.has(storagePath)) continue;
      const local = path.join(BUILTIN_FONT_DIR, path.basename(storagePath));
      if (!fs.existsSync(local)) continue;
      await store.put(storagePath, fs.readFileSync(local), storagePath.endsWith('.otf') ? 'font/otf' : 'font/ttf');
      fontsUploaded += 1;
    }
  }

  // 2. Background (deduplicated by sha256)
  const { asset } = await uploadAsset(db, store, null, {
    name: 'template.pdf',
    bytes: new Uint8Array(fs.readFileSync(LEGACY_BACKGROUND_FILE)),
  });

  // 3 and 4, together
  return db.tx(async (tx) => {
    let templateCreated = false;
    let [template] = await tx.query<{ id: string }>(
      'select id from public.templates where name = $1 order by created_at limit 1',
      [DEFAULT_TEMPLATE_NAME]
    );
    if (!template) {
      const doc = buildDefaultDocument(asset.id);
      [template] = await tx.query<{ id: string }>(
        `insert into public.templates (name, description, draft_document)
         values ($1, $2, $3::jsonb) returning id`,
        [DEFAULT_TEMPLATE_NAME, 'O certificado usado até a criação dos templates (fundo template.pdf e textos do config.ts).', JSON.stringify(doc)]
      );
      const [version] = await tx.query<{ id: string }>(
        `insert into public.template_versions (template_id, version_number, document, page_size, page_count, notes)
         values ($1, 1, $2::jsonb, $3, $4, 'Migração do certificado atual') returning id`,
        [template.id, JSON.stringify(doc), doc.pageSize, doc.pages.length]
      );
      await tx.query('update public.templates set current_version_id = $2 where id = $1', [template.id, version.id]);
      await audit(tx, null, 'template.create', 'template', template.id, { name: DEFAULT_TEMPLATE_NAME, seed: true });
      await audit(tx, null, 'template.publish', 'template', template.id, { version: 1, versionId: version.id, seed: true });
      templateCreated = true;
    }
    const linked = await tx.query<{ id: string }>(
      'update public.courses set template_id = $1 where template_id is null and deleted_at is null returning id',
      [template.id]
    );
    for (const course of linked) {
      await audit(tx, null, 'course.set_template', 'course', course.id, { from: null, to: template.id, seed: true });
    }
    return { fontsUploaded, templateCreated, coursesLinked: linked.length };
  });
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(path.join(__dirname, '..', '..', '.env'));
  } catch {
    // variables may come from the environment itself
  }
  const { DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('defina DATABASE_URL, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (backend/.env)');
  }
  const db = createPostgresDb(DATABASE_URL);
  try {
    const store = supabaseFileStore(createServiceClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY), 'template-assets');
    const result = await seedTemplates(db, store);
    console.log(
      `templates: ${result.fontsUploaded} arquivo(s) de fonte enviados, ` +
        `${result.templateCreated ? `"${DEFAULT_TEMPLATE_NAME}" criado e publicado` : 'template padrão já existia'}, ` +
        `${result.coursesLinked} curso(s) vinculado(s)`
    );
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`carga de templates falhou: ${(err as Error).message}`);
    process.exit(1);
  });
}
