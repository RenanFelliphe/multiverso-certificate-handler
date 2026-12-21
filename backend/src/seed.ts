// seed.ts
// Initial load of the registration data (M4): the managed lists with the
// values already known and the courses that appear in the current CSVs.
// Safe to run again: whatever already exists (by name, ignoring
// accents/case) is left as it is — edits made in the interface are kept.
//
// Usage (needs DATABASE_URL in backend/.env):
//   pnpm --filter backend seed

import path from 'path';
import { createPostgresDb, type Db } from './db';
import { courseKey } from './nameNormalizer';

export const SEED_LISTS = {
  course_sources: ['Multiverso', 'IBM SkillsBuild', 'Microsoft'],
  programs: ['Rio Pomba Valley'],
  subject_areas: ['Inteligência Artificial', 'Empregabilidade', 'Letramento Digital'],
} as const;

export const SEED_COURSES: {
  name: string;
  hours: number;
  source: string;
  program: string;
  area: string;
}[] = [
  { name: 'Fluência Inteligência Artificial', hours: 8, source: 'Multiverso', program: 'Rio Pomba Valley', area: 'Inteligência Artificial' },
  { name: 'Inteligência Artificial para Estudantes', hours: 5, source: 'Multiverso', program: 'Rio Pomba Valley', area: 'Inteligência Artificial' },
  { name: 'Empregabilidade com Microsoft Copilot', hours: 4, source: 'Multiverso', program: 'Rio Pomba Valley', area: 'Empregabilidade' },
  { name: 'Preparação para o Mercado de Trabalho', hours: 5, source: 'Multiverso', program: 'Rio Pomba Valley', area: 'Empregabilidade' },
  { name: 'Letramento Digital e Produtividade', hours: 6, source: 'Multiverso', program: 'Rio Pomba Valley', area: 'Letramento Digital' },
];

export interface SeedResult {
  lists: number;
  courses: number;
}

/** Creates what is missing; returns how many rows were created. */
export async function seedCatalog(db: Db): Promise<SeedResult> {
  return db.tx(async (tx) => {
    let lists = 0;
    for (const [table, names] of Object.entries(SEED_LISTS)) {
      for (const name of names) {
        const rows = await tx.query(
          `insert into public.${table} (name, name_key) values ($1, $2) on conflict do nothing returning id`,
          [name, courseKey(name)]
        );
        lists += rows.length;
      }
    }
    let courses = 0;
    for (const course of SEED_COURSES) {
      const rows = await tx.query(
        `insert into public.courses (name, name_key, default_hours, source_id, program_id, subject_area_id)
         select $1, $2, $3,
                (select id from public.course_sources where name_key = $4),
                (select id from public.programs where name_key = $5),
                (select id from public.subject_areas where name_key = $6)
          where not exists (select 1 from public.courses where name_key = $2 and deleted_at is null)
         returning id`,
        [course.name, courseKey(course.name), course.hours, courseKey(course.source), courseKey(course.program), courseKey(course.area)]
      );
      courses += rows.length;
    }
    return { lists, courses };
  });
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(path.join(__dirname, '..', '.env'));
  } catch {
    // variables may come from the environment itself
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('defina DATABASE_URL (backend/.env)');
  const db = createPostgresDb(url);
  try {
    const { lists, courses } = await seedCatalog(db);
    console.log(`carga inicial: ${lists} item(ns) de lista e ${courses} curso(s) criados`);
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`carga inicial falhou: ${(err as Error).message}`);
    process.exit(1);
  });
}
