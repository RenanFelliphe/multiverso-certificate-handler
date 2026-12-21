// Chunked jobs (docs/arquitetura/design.md §1) through the real API, on the
// real schema (PGlite) and an in-memory bucket.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { startTestApp, type TestApp } from '../testing/testApp';
import { createJobEngine, type JobHandler } from './engine';
import { generateHandler, type GenerateInput } from './generateJob';
import { dbJobRepository } from './repository';
import { groupByPages } from './splitJob';

const student = (name: string) => ({
  name,
  course: 'Fluência em IA',
  hours: '20',
  completionDate: '7 de agosto de 2026',
});

async function pdfWithPages(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([200, 200]).drawText(`pagina ${i + 1}`, { x: 20, y: 100 });
  return doc.save();
}

async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

/** The final file of a done job, read back from the in-memory bucket. */
function resultBytes(t: TestApp, job: { result: { download: { url: string } } }): Uint8Array {
  const path = job.result.download.url.replace(/^memory:\/\//, '').replace(/\?.*$/, '');
  const bytes = t.store.files.get(path);
  assert.ok(bytes, `arquivo final ausente: ${path}`);
  return bytes;
}

/** Sends every part, like the browser, then assembles. */
async function runAll(t: TestApp, token: string, job: { id: string; partsTotal: number }) {
  for (let n = 0; n < job.partsTotal; n++) {
    const res = await t.call(`/api/jobs/${job.id}/parts/${n}`, { method: 'POST', token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  const done = await t.call(`/api/jobs/${job.id}/assemble`, { method: 'POST', token });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'done');
  return done.body;
}

describe('trabalhos em partes', () => {
  let t: TestApp;
  let token: string;
  let otherToken: string;
  let ownerToken: string;

  before(async () => {
    t = await startTestApp({ chunk: 2 });
    token = t.login(await t.db.createUser({ role: 'admin' }));
    otherToken = t.login(await t.db.createUser({ role: 'admin' }));
    ownerToken = t.login(await t.db.createUser({ role: 'owner' }), { hasVerifiedFactor: true, aal: 'aal2' });
  });
  after(() => t.close());

  it('gerador em ZIP: 3 alunos em partes de 2, partes e entradas apagadas no fim', async () => {
    const created = await t.call('/api/jobs/generate', {
      method: 'POST',
      token,
      json: { format: 'zip', students: [student('Ana Souza'), student('Bruno Lima'), student('Ana Souza')] },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.partsTotal, 2);
    assert.equal(created.body.nextPart, 0);

    const done = await runAll(t, token, created.body);
    assert.equal(done.partsDone, 2);
    assert.equal(done.result.successes.length, 3);
    assert.deepEqual(done.result.failures, []);
    assert.equal(done.result.download.fileName, 'certificados.zip');

    const zip = await JSZip.loadAsync(resultBytes(t, done));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
    assert.equal(names.length, 3);
    assert.ok(names.some((n) => n.includes('(2)')), 'nome repetido ganha sufixo');

    const left = await t.store.list(`jobs/${created.body.id}`);
    assert.equal(left.length, 1, `só o resultado fica: ${left.join(', ')}`);
  });

  it('gerador em PDF único: um aluno com problema não derruba o trabalho', async () => {
    const created = await t.call('/api/jobs/generate', {
      method: 'POST',
      token,
      json: { format: 'merged', students: [student('Carla Dias'), student('Nome Muito Comprido '.repeat(40).trim()), student('Davi Reis')] },
    });
    const done = await runAll(t, token, created.body);
    assert.equal(done.result.successes.length, 2);
    assert.equal(done.result.failures.length, 1);
    assert.equal(await pageCount(resultBytes(t, done)), 2);
  });

  it('juntar antes do fim → 409; repetir parte pronta não reprocessa', async () => {
    const created = await t.call('/api/jobs/generate', {
      method: 'POST',
      token,
      json: { format: 'merged', students: [student('Eva'), student('Fábio'), student('Gil')] },
    });
    const { id } = created.body;
    const first = await t.call(`/api/jobs/${id}/parts/0`, { method: 'POST', token });
    assert.equal(first.body.partsDone, 1);
    assert.equal(first.body.nextPart, 1);
    const again = await t.call(`/api/jobs/${id}/parts/0`, { method: 'POST', token });
    assert.equal(again.body.partsDone, 1);
    const early = await t.call(`/api/jobs/${id}/assemble`, { method: 'POST', token });
    assert.equal(early.status, 409);
    assert.equal(early.body.code, 'parts_missing');
    assert.equal((await t.call(`/api/jobs/${id}/parts/9`, { method: 'POST', token })).status, 404);
  });

  it('outro admin não vê o trabalho; o owner vê', async () => {
    const created = await t.call('/api/jobs/generate', {
      method: 'POST',
      token,
      json: { format: 'zip', students: [student('Hugo')] },
    });
    assert.equal((await t.call(`/api/jobs/${created.body.id}`, { token: otherToken })).status, 403);
    assert.equal((await t.call(`/api/jobs/${created.body.id}`, { token: ownerToken })).status, 200);
    assert.equal((await t.call('/api/jobs/nao-e-um-id', { token })).status, 404);
  });

  it('cancelar apaga os arquivos e impede novas partes', async () => {
    const created = await t.call('/api/jobs/generate', {
      method: 'POST',
      token,
      json: { format: 'zip', students: [student('Íris'), student('João'), student('Kátia')] },
    });
    const { id } = created.body;
    await t.call(`/api/jobs/${id}/parts/0`, { method: 'POST', token });
    const canceled = await t.call(`/api/jobs/${id}/cancel`, { method: 'POST', token });
    assert.equal(canceled.body.status, 'canceled');
    assert.deepEqual(await t.store.list(`jobs/${id}`), []);
    const res = await t.call(`/api/jobs/${id}/parts/1`, { method: 'POST', token });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'job_canceled');
  });

  it('separador: a cada 2 páginas, em ZIP e em PDF único', async () => {
    const pdf = await pdfWithPages(5);
    const split = async (output: 'zip' | 'single') => {
      const form = new FormData();
      form.append('file', new Blob([Buffer.from(pdf)], { type: 'application/pdf' }), 'Turma Março.pdf');
      form.append(
        'config',
        JSON.stringify({ rules: [], mode: { kind: 'everyN', n: 2 }, output, naming: { kind: 'pages' } })
      );
      const created = await t.call('/api/jobs/split', { method: 'POST', token, body: form });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      return runAll(t, token, created.body);
    };

    const zipped = await split('zip');
    assert.equal(zipped.partsTotal, 3); // arquivos de 2, 2 e 1 páginas, até 2 páginas por parte
    assert.equal(zipped.result.files.length, 3);
    assert.equal(zipped.result.totalPages, 5);
    assert.equal(zipped.result.download.fileName, 'Turma Março-separado.zip');
    const zip = await JSZip.loadAsync(resultBytes(t, zipped));
    const entries = Object.keys(zip.files);
    assert.equal(entries.length, 3);
    assert.equal(await pageCount(await zip.files[entries[0]].async('uint8array')), 2);

    const single = await split('single');
    assert.equal(await pageCount(resultBytes(t, single)), 5);
  });

  it('agrupador: ordem explícita com item repetido', async () => {
    const form = new FormData();
    form.append('files', new Blob([Buffer.from(await pdfWithPages(1))], { type: 'application/pdf' }), 'a.pdf');
    form.append('files', new Blob([Buffer.from(await pdfWithPages(2))], { type: 'application/pdf' }), 'b.pdf');
    form.append('order', JSON.stringify([1, 0, 1]));
    form.append('fileName', 'Lote final');
    const created = await t.call('/api/jobs/merge', { method: 'POST', token, body: form });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.partsTotal, 2);
    const done = await runAll(t, token, created.body);
    assert.equal(done.result.count, 3);
    assert.equal(done.result.pageCount, 5);
    assert.equal(done.result.download.fileName, 'Lote final.pdf');
    assert.equal(await pageCount(resultBytes(t, done)), 5);
  });

  it('entrada inválida vira 400 sem criar trabalho', async () => {
    const res = await t.call('/api/jobs/generate', { method: 'POST', token, json: { format: 'zip', students: [] } });
    assert.equal(res.status, 400);
    const form = new FormData();
    form.append('files', new Blob([Buffer.from('não é pdf')]), 'x.pdf');
    assert.equal((await t.call('/api/jobs/merge', { method: 'POST', token, body: form })).status, 400);
    const [{ count }] = await t.db.query<{ count: number }>(
      "select count(*)::int as count from public.processing_jobs where kind = 'tool_merge'"
    );
    assert.equal(count, 1);
  });
});

describe('falha e retomada', () => {
  let t: TestApp;
  let token: string;
  let failing = true;
  let clock = Date.now();

  // The real generator, except that part 1 fails while `failing` is on.
  const flaky: JobHandler<GenerateInput> = {
    ...generateHandler,
    async processPart(job, index, files) {
      if (index === 1 && failing) throw new Error('falha simulada');
      return generateHandler.processPart(job, index, files);
    },
  };

  before(async () => {
    t = await startTestApp({ chunk: 1, handlers: [flaky as JobHandler<never>], now: () => clock });
    token = t.login(await t.db.createUser({ role: 'admin' }));
  });
  after(() => t.close());

  it('3 tentativas → falhou; "tentar de novo" refaz só o que faltou', async () => {
    const created = await t.call('/api/jobs/generate', {
      method: 'POST',
      token,
      json: { format: 'merged', students: [student('Lia'), student('Max'), student('Noé')] },
    });
    const { id } = created.body;
    assert.equal((await t.call(`/api/jobs/${id}/parts/0`, { method: 'POST', token })).status, 200);

    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await t.call(`/api/jobs/${id}/parts/1`, { method: 'POST', token });
      assert.equal(res.status, 500);
      assert.match(res.body.error, /falha simulada/);
    }
    const failed = await t.call(`/api/jobs/${id}`, { token });
    assert.equal(failed.body.status, 'failed');
    assert.match(failed.body.error, /parte 2 de 3: falha simulada/);
    assert.equal((await t.call(`/api/jobs/${id}/parts/1`, { method: 'POST', token })).body.code, 'job_failed');

    failing = false;
    const retried = await t.call(`/api/jobs/${id}/retry`, { method: 'POST', token });
    assert.equal(retried.body.status, 'running');
    assert.equal(retried.body.partsDone, 1); // a parte 1 (já pronta) não volta
    assert.equal(retried.body.nextPart, 1);
    const done = await runAll(t, token, { id, partsTotal: 3 });
    assert.equal(done.result.successes.length, 3);
  });

  it('limpeza diária: trabalho antigo perde os arquivos; inacabado vira cancelado', async () => {
    const make = () =>
      t.call('/api/jobs/generate', { method: 'POST', token, json: { format: 'merged', students: [student('Olga')] } });
    const finished = await runAll(t, token, (await make()).body);
    const pending = (await make()).body;

    clock += 8 * 86_400_000;
    token = t.login((await t.db.query<{ id: string }>("select id from public.profiles where role = 'admin'"))[0].id);
    // created_at comes from the database clock: move the jobs back instead.
    await t.db.query("update public.processing_jobs set created_at = now() - interval '8 days'");

    const engine = createJobEngine({ repository: dbJobRepository(t.db), store: t.store, handlers: [], now: () => clock });
    const outcome = await engine.cleanup(7);
    assert.equal(outcome.errors, 0);

    const doneView = (await t.call(`/api/jobs/${finished.id}`, { token })).body;
    assert.equal(doneView.status, 'done');
    assert.equal(doneView.result.expired, true);
    assert.equal(doneView.result.download, null);
    const pendingView = (await t.call(`/api/jobs/${pending.id}`, { token })).body;
    assert.equal(pendingView.status, 'canceled');
    assert.deepEqual(await t.store.list(`jobs/${finished.id}`), []);
    assert.equal((await engine.cleanup(7)).cleaned, 0, 'idempotente');
  });
});

describe('groupByPages', () => {
  it('agrupa itens consecutivos sem passar do limite (mínimo 1 por grupo)', () => {
    assert.deepEqual(groupByPages([2, 2, 1], 2), [[0], [1], [2]]);
    assert.deepEqual(groupByPages([3, 1, 1, 1], 3), [[0], [1, 2, 3]]);
    assert.deepEqual(groupByPages([1, 1, 1, 1, 1], 50), [[0, 1, 2, 3, 4]]);
  });
});
