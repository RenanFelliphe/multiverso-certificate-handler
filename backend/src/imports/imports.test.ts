// Persisted import (M5) through the real API on the real schema (PGlite):
// editions per course, selection rule, fixed checks, homonyms, aliases,
// hours, attributes, saved rule, .xlsx, and re-importing the same file.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import { nameKey } from '../nameNormalizer';
import { startTestApp, type TestApp } from '../testing/testApp';
import { seedTemplates } from '../templates/seed';

describe('importação', () => {
  let t: TestApp;
  let admin: string;
  let ia: { id: string };
  let excel: { id: string };
  let novIa: { id: string };
  let outIa: { id: string };
  let novExcel: { id: string };
  let closed: { id: string };

  const upload = (path: string, content: string | Buffer, fileName: string, options: Record<string, unknown> = {}) => {
    const body = new FormData();
    body.append('file', new Blob([typeof content === 'string' ? content : new Uint8Array(content)]), fileName);
    body.append('options', JSON.stringify(options));
    return t.call(path, { method: 'POST', token: admin, body });
  };
  const analyze = (content: string | Buffer, options: Record<string, unknown> = {}, fileName = 'turma.csv') =>
    upload('/api/imports/analyze', content, fileName, options);
  const commit = (content: string | Buffer, options: Record<string, unknown> = {}, fileName = 'turma.csv') =>
    upload('/api/imports', content, fileName, options);

  const post = async (path: string, json: unknown) => {
    const res = await t.call(path, { method: 'POST', token: admin, json });
    assert.ok(res.status < 300, JSON.stringify(res.body));
    return res.body;
  };

  before(async () => {
    t = await startTestApp();
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    // the default template: new courses are linked to it
    await seedTemplates(t.db, t.templateStore);
    ia = await post('/api/courses', { name: 'IA para Educadores', defaultHours: 8, defaultModality: 'live_online' });
    excel = await post('/api/courses', { name: 'Excel Básico', defaultHours: 10, defaultModality: 'in_person' });
    novIa = await post(`/api/courses/${ia.id}/editions`, { name: 'Turma Nov/2026', startsOn: '2026-11-01', endsOn: '2026-11-30' });
    outIa = await post(`/api/courses/${ia.id}/editions`, { name: 'Turma Out/2026', startsOn: '2026-10-01', endsOn: '2026-10-31' });
    novExcel = await post(`/api/courses/${excel.id}/editions`, { name: 'Turma Nov/2026', startsOn: '2026-11-03', endsOn: '2026-11-28' });
    closed = await post(`/api/courses/${excel.id}/editions`, { name: 'Turma Set/2026', startsOn: '2026-09-01', endsOn: '2026-09-30' });
    await post(`/api/editions/${closed.id}/close`, {});
  });
  after(() => t.close());

  const CSV = [
    'Nome;E-mail;Curso;Nota Final;Presença;Cidade;UF;Gênero',
    'cláudia CRISTINA da silva;claudia@ex.com;IA para Educadores;85;90;cataguases;Minas Gerais;F',
    'Bruno Alves;bruno@ex.com;IA para Educadores;55;90;;;',
    'Carla Dias;;IA para Educadores;;80;;;talvez',
    'Davi Souza;davi@ex.com;Excel Básico;70;80;Leopoldina;MG;M',
    'Total;;;;;;;',
  ].join('\n');
  const notaRule = {
    groups: [
      {
        conditions: [
          { kind: 'column', column: 'Nota Final', test: { type: 'number', op: 'gt', value: { kind: 'value', value: 60 } } },
          { kind: 'column', column: 'Presença', test: { type: 'number', op: 'gte', value: { kind: 'value', value: 75 } } },
        ],
      },
    ],
  };

  it('sem edição escolhida: tudo em revisar e importação bloqueada', async () => {
    const res = await analyze(CSV);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const a = res.body;
    assert.equal(a.format, 'csv');
    assert.equal(a.mapping.name, 'Nome');
    assert.equal(a.mapping.course, 'Curso');
    assert.equal(a.mapping.hours, null);
    assert.deepEqual(a.courses.map((c: any) => [c.course?.name, c.rows, c.problem]), [
      ['IA para Educadores', 3, 'escolha a edição'],
      ['Excel Básico', 1, 'escolha a edição'],
    ]);
    // "Total" has no known course
    const total = a.rows.find((r: any) => r.cells[0] === 'Total');
    assert.equal(total.status, 'review');
    assert.equal(a.canImport, false);
    assert.ok(a.blockers.some((b: string) => b.includes('escolha a edição')));
    // edition of another course is refused
    const wrong = await analyze(CSV, { editions: { [ia.id]: novExcel.id } });
    assert.equal(wrong.body.courses[0].problem, 'a edição escolhida não é deste curso (ou foi excluída)');
    const closedRes = await analyze(CSV, { editions: { [excel.id]: closed.id } });
    assert.equal(closedRes.body.courses[1].problem, 'a edição está encerrada — reabra-a para importar');
  });

  it('regra + verificações: recebe, não recebe, revisar; ignorar linha; decisão manual', async () => {
    const editions = { [ia.id]: novIa.id, [excel.id]: novExcel.id };
    const res = await analyze(CSV, { editions, rule: notaRule });
    const a = res.body;
    const byName = (n: string) => a.rows.find((r: any) => r.cells[0] === n);
    assert.equal(a.ruleText, 'Recebe quem atende a: Nota Final > 60 e Presença ≥ 75.');
    assert.equal(byName('cláudia CRISTINA da silva').status, 'receive');
    assert.equal(byName('Bruno Alves').status, 'reject');
    assert.equal(byName('Bruno Alves').reason, 'Nota Final: 55 ≤ 60');
    assert.equal(byName('Carla Dias').status, 'review');
    assert.match(byName('Carla Dias').reason, /Nota Final vazia/);
    assert.equal(byName('Total').status, 'review');
    assert.equal(a.canImport, false);

    // Ignore "Total"; Carla approved by hand; Bruno stays rejected.
    const lineOf = (n: string) => byName(n).line;
    const opts = { editions, rule: notaRule, ignoredRows: [lineOf('Total')], overrides: { [lineOf('Carla Dias')]: 'receive' } };
    const b = (await analyze(CSV, opts)).body;
    const carla = b.rows.find((r: any) => r.cells[0] === 'Carla Dias');
    assert.equal(carla.status, 'receive');
    assert.equal(carla.decidedBy, 'manual');
    assert.equal(carla.ruleOutcome, 'review');
    assert.ok(carla.warnings.some((w: string) => w.includes('gênero não reconhecido')));
    assert.equal(b.rows.find((r: any) => r.cells[0] === 'Total').status, 'ignored');
    assert.deepEqual(
      { receive: b.counts.receive, reject: b.counts.reject, review: b.counts.review, ignored: b.counts.ignored },
      { receive: 3, reject: 1, review: 0, ignored: 1 }
    );
    assert.equal(b.canImport, true, JSON.stringify(b.blockers));
    // a manual "receive" never overrides an unreadable certificate field
    const forced = (await analyze(CSV, { editions, rule: notaRule, overrides: { [lineOf('Total')]: 'receive' } })).body;
    assert.equal(forced.rows.find((r: any) => r.cells[0] === 'Total').status, 'review');
  });

  it('importa: alunos, certificados pendentes, linha inteira guardada, data = fim da edição, regra salva', async () => {
    const lines = { total: 6, carla: 4 };
    const opts = {
      editions: { [ia.id]: novIa.id, [excel.id]: novExcel.id },
      rule: notaRule,
      ignoredRows: [lines.total],
      overrides: { [lines.carla]: 'receive' },
    };
    const res = await commit(CSV, opts);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.created, 3);
    assert.equal(res.body.newStudents, 3);
    assert.equal(res.body.notReceived, 1);
    assert.equal(res.body.ruleSaved, true);
    assert.deepEqual(res.body.editions.map((e: any) => [e.courseName, e.created]).sort(), [
      ['Excel Básico', 1],
      ['IA para Educadores', 2],
    ]);

    const [claudia] = await t.db.query<any>(
      `select s.name, s.email, s.city, s.state, s.gender, c.completion_date::text as completion_date, c.status,
              c.source_data, c.hours_override, c.import_id
         from public.students s join public.certificates c on c.student_id = s.id
        where s.name_key = $1`,
      [nameKey('Cláudia Cristina da Silva')]
    );
    assert.equal(claudia.name, 'Cláudia Cristina da Silva');
    assert.equal(claudia.email, 'claudia@ex.com');
    assert.equal(claudia.city, 'Cataguases');
    assert.equal(claudia.state, 'MG');
    assert.equal(claudia.gender, 'female');
    assert.equal(claudia.status, 'pending');
    assert.equal(claudia.completion_date, '2026-11-30');
    assert.equal(claudia.hours_override, null);
    assert.equal(claudia.source_data['Nota Final'], '85');
    assert.equal(claudia.source_data['Presença'], '90');

    const [imp] = await t.db.query<any>('select * from public.imports where id = $1', [res.body.importId]);
    assert.equal(imp.accepted_rows, 3);
    assert.equal(imp.rejected_rows, 1);
    assert.equal(imp.selection.notReceived[0].reason, 'Nota Final: 55 ≤ 60');
    assert.deepEqual(imp.selection.ignored, [lines.total]);
    assert.equal(imp.selection.manual[0].decision, 'receive');
    const actions = await t.db.query<{ action: string }>(
      "select action from public.audit_log where action in ('import.create', 'course.selection_rule') order by id"
    );
    // the rule saved in both courses of the file, then the import itself
    assert.deepEqual(actions.map((a) => a.action), ['course.selection_rule', 'course.selection_rule', 'import.create']);
  });

  it('reimportar o mesmo arquivo não cria nada (já tem certificado nesta edição)', async () => {
    const opts = { editions: { [ia.id]: novIa.id, [excel.id]: novExcel.id }, rule: notaRule, ignoredRows: [6], overrides: { 4: 'receive' } };
    const a = (await analyze(CSV, opts)).body;
    const claudia = a.rows.find((r: any) => r.cells[0].startsWith('cláudia'));
    assert.equal(claudia.status, 'reject');
    assert.match(claudia.reason, /já tem certificado deste curso nesta edição \(Turma Nov\/2026\)/);
    assert.equal(a.counts.receive, 0);
    const res = await commit(CSV, opts);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'not_ready');
    const [{ n }] = await t.db.query<{ n: number }>('select count(*)::int as n from public.certificates');
    assert.equal(n, 3);
  });

  it('regra salva volta na próxima importação; coluna sumida → religar', async () => {
    const opts = { editions: { [ia.id]: outIa.id } };
    const next = ['Nome;Curso;Nota Final;Presença', 'Elisa Lima;IA para Educadores;90;100'].join('\n');
    const a = (await analyze(next, opts)).body;
    assert.equal(a.ruleSource, 'saved');
    assert.equal(a.ruleText, 'Recebe quem atende a: Nota Final > 60 e Presença ≥ 75.');
    assert.equal(a.rows[0].status, 'receive');

    const renamed = ['Nome;Curso;Nota Final;Frequência', 'Elisa Lima;IA para Educadores;90;100'].join('\n');
    const b = (await analyze(renamed, opts)).body;
    assert.deepEqual(b.ruleMissingColumns, ['Presença']);
    assert.equal(b.rows[0].status, 'review');
    assert.equal(b.canImport, false);
  });

  it('refazendo em outra edição: aviso, não bloqueio; atributo vazio não apaga', async () => {
    const file = ['Nome;Curso;Cidade;Data de conclusão', 'Claudia Cristina da Silva;IA para Educadores;;15/10/2026'].join('\n');
    const opts = { editions: { [ia.id]: outIa.id }, rule: null, saveRule: false };
    const a = (await analyze(file, opts)).body;
    const row = a.rows[0];
    assert.equal(row.status, 'receive');
    assert.equal(row.student.kind, 'existing');
    assert.equal(row.redo, 'já tem certificado deste curso na edição Turma Nov/2026');
    assert.equal(row.data.completionDate, '2026-10-15');
    const res = await commit(file, opts);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.newStudents, 0);
    assert.equal(res.body.ruleSaved, false);
    const [s] = await t.db.query<{ city: string; email: string; name: string }>(
      'select city, email, name from public.students where name_key = $1',
      [nameKey('Claudia Cristina da Silva')]
    );
    assert.equal(s.city, 'Cataguases');
    assert.equal(s.email, 'claudia@ex.com');
    // the saved rule was kept (saveRule: false)
    const [{ n }] = await t.db.query<{ n: number }>('select count(*)::int as n from public.course_selection_rules');
    assert.equal(n, 2);
  });

  it('homônimo: mesmo nome com outro e-mail pede escolha; "nova pessoa" cria o próximo número', async () => {
    const file = ['Nome;E-mail;Curso', 'Bruno Alves;bruno.outro@ex.com;Excel Básico', 'Davi Souza;davi.novo@ex.com;Excel Básico'].join('\n');
    // Davi already has a certificate in Excel Nov; Bruno exists only as a rejected row (no student) — create one first.
    await t.db.query(
      "insert into public.students (name, name_key, email) values ('Bruno Alves', $1, 'bruno@ex.com')",
      [nameKey('Bruno Alves')]
    );
    const opts = { editions: { [excel.id]: novExcel.id }, rule: null, saveRule: false };
    const a = (await analyze(file, opts)).body;
    const bruno = a.rows[0];
    assert.equal(bruno.student.kind, 'choose');
    assert.match(bruno.student.why, /outro e-mail \(bruno@ex.com\)/);
    assert.deepEqual(bruno.pending, ['student']);
    const davi = a.rows[1];
    assert.equal(davi.student.kind, 'choose');
    assert.ok(davi.warnings.some((w: string) => w.includes('já tem certificado nesta edição')));
    assert.equal(a.canImport, false);

    const daviId = davi.student.candidates[0].id;
    const decided = { ...opts, students: { [bruno.line]: 'new', [davi.line]: daviId } };
    const b = (await analyze(file, decided)).body;
    assert.equal(b.rows[0].student.kind, 'new');
    assert.ok(b.rows[0].warnings.some((w: string) => w.includes('novo homônimo')));
    assert.equal(b.rows[1].status, 'reject');
    assert.match(b.rows[1].reason, /já tem certificado/);
    const res = await commit(file, decided);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const brunos = await t.db.query<{ homonym_seq: number; email: string }>(
      'select homonym_seq, email from public.students where name_key = $1 order by homonym_seq',
      [nameKey('Bruno Alves')]
    );
    assert.deepEqual(brunos, [
      { homonym_seq: 1, email: 'bruno@ex.com' },
      { homonym_seq: 2, email: 'bruno.outro@ex.com' },
    ]);
  });

  it('apelido de aluno mesclado leva ao aluno que ficou; aluno excluído não é reutilizado', async () => {
    const [{ id: kept }] = await t.db.query<{ id: string }>(
      "insert into public.students (name, name_key) values ('Fernanda Costa', $1) returning id",
      [nameKey('Fernanda Costa')]
    );
    await t.db.query('insert into public.student_aliases (name_key, student_id) values ($1, $2)', [nameKey('Fernanda C Costa'), kept]);
    await t.db.query(
      "insert into public.students (name, name_key, deleted_at) values ('Gabriel Reis', $1, now())",
      [nameKey('Gabriel Reis')]
    );
    const file = ['Nome;Curso', 'FERNANDA C. COSTA;Excel Básico', 'Gabriel Reis;Excel Básico'].join('\n');
    const opts = { editions: { [excel.id]: novExcel.id }, rule: null, saveRule: false };
    const a = (await analyze(file, opts)).body;
    assert.deepEqual(a.rows[0].student, { kind: 'existing', id: kept, name: 'Fernanda Costa', via: 'alias' });
    assert.equal(a.rows[1].student.kind, 'new');
    assert.ok(a.rows[1].warnings.some((w: string) => w.includes('aluno excluído')));
    const res = await commit(file, opts);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const [{ name }] = await t.db.query<{ name: string }>('select name from public.students where id = $1', [kept]);
    assert.equal(name, 'Fernanda Costa');
    const gabriels = await t.db.query<{ homonym_seq: number }>(
      'select homonym_seq from public.students where name_key = $1 and deleted_at is null',
      [nameKey('Gabriel Reis')]
    );
    assert.deepEqual(gabriels, [{ homonym_seq: 2 }]);
  });

  it('linhas duplicadas: manter a última, a primeira ou revisar', async () => {
    const file = ['Nome;E-mail', 'Helena Prado;helena@ex.com', 'Helena  PRADO;helena@ex.com', 'Igor Melo;'].join('\n');
    const base = { courseId: excel.id, editions: { [excel.id]: novExcel.id }, rule: null, saveRule: false };
    const last = (await analyze(file, base)).body;
    assert.equal(last.courseColumn, false);
    assert.deepEqual(last.rows.map((r: any) => r.status), ['reject', 'receive', 'receive']);
    assert.equal(last.rows[0].reason, 'linha duplicada: fica a linha 3');
    const first = (await analyze(file, { ...base, duplicates: 'keep_first' })).body;
    assert.deepEqual(first.rows.map((r: any) => r.status), ['receive', 'reject', 'receive']);
    const review = (await analyze(file, { ...base, duplicates: 'review' })).body;
    assert.deepEqual(review.rows.map((r: any) => r.status), ['review', 'review', 'receive']);
    // marking one as "não recebe" resolves it
    const fixed = (await analyze(file, { ...base, duplicates: 'review', overrides: { 2: 'reject' } })).body;
    assert.deepEqual(fixed.rows.map((r: any) => r.status), ['reject', 'receive', 'receive']);
  });

  it('carga diferente da padrão pede escolha; "planilha" grava hours_override', async () => {
    const file = ['Nome;Carga Horária', 'Julia Nunes;6h', 'Kaique Rocha;10'].join('\n');
    const base = { courseId: excel.id, editions: { [excel.id]: novExcel.id }, rule: null, saveRule: false };
    const a = (await analyze(file, base)).body;
    assert.deepEqual(a.rows[0].pending, ['hours']);
    assert.deepEqual(a.rows[1].pending, []);
    assert.equal(a.canImport, false);
    const res = await commit(file, { ...base, hours: { 2: 'file' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const rows = await t.db.query<{ name: string; hours: number | null }>(
      `select s.name, c.hours_override::float8 as hours from public.certificates c
         join public.students s on s.id = c.student_id where s.name in ('Julia Nunes', 'Kaique Rocha') order by s.name`
    );
    assert.deepEqual(rows, [
      { name: 'Julia Nunes', hours: 6 },
      { name: 'Kaique Rocha', hours: null },
    ]);
  });

  it('curso não cadastrado: revisar, com sugestão do mais parecido', async () => {
    const file = ['Nome;Curso', 'Lara Pinto;Excel Basico 2026'].join('\n');
    const a = (await analyze(file, { rule: null })).body;
    assert.equal(a.courses[0].course, null);
    assert.equal(a.courses[0].suggestion?.name, 'Excel Básico');
    assert.match(a.rows[0].reason, /curso não cadastrado: "Excel Basico 2026" \(parecido: "Excel Básico"\)/);
  });

  it('.xlsx: aba escolhida, datas reais, porcentagem como 75, cabeçalho abaixo do título', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Resumo').addRow(['nada aqui']);
    const ws = wb.addWorksheet('Notas');
    ws.addRow(['Relatório da turma']);
    ws.addRow([]);
    ws.addRow(['Nome', 'Curso', 'Presença', 'Data de conclusão', 'Nascimento']);
    ws.addRow(['Marina Teles', 'IA para Educadores', 0.75, new Date(Date.UTC(2026, 10, 20)), new Date(Date.UTC(2001, 4, 3))]);
    ws.addRow(['Nina Barros', 'IA para Educadores', 0.5, new Date(Date.UTC(2026, 10, 21)), null]);
    ws.getColumn(3).numFmt = '0%';
    ws.getColumn(4).numFmt = 'dd/mm/yyyy';
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const presence = {
      groups: [{ conditions: [{ kind: 'column', column: 'Presença', test: { type: 'number', op: 'gte', value: { kind: 'value', value: 75 } } }] }],
    };
    const opts = { sheet: 'Notas', editions: { [ia.id]: outIa.id }, rule: presence, saveRule: false };

    const first = (await analyze(buffer, { ...opts, sheet: undefined }, 'turma.xlsx')).body;
    assert.deepEqual(first.sheets, ['Resumo', 'Notas']);
    assert.equal(first.sheet, 'Resumo');

    const a = (await analyze(buffer, opts, 'turma.xlsx')).body;
    assert.equal(a.format, 'xlsx');
    assert.equal(a.headerRow, 3);
    assert.equal(a.columns.find((c: any) => c.name === 'Presença').type, 'number');
    assert.equal(a.rows[0].cells[2], '75%');
    assert.equal(a.rows[0].read[2], '75');
    assert.equal(a.rows[0].status, 'receive');
    assert.equal(a.rows[1].status, 'reject');
    assert.equal(a.rows[1].reason, 'Presença: 50 < 75');
    assert.equal(a.rows[0].data.completionDate, '2026-11-20');
    assert.equal(a.rows[0].data.attributes.birthDate, '2001-05-03');

    const res = await commit(buffer, opts, 'turma.xlsx');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const [imp] = await t.db.query<any>('select file_format, sheet_name from public.imports where id = $1', [res.body.importId]);
    assert.deepEqual(imp, { file_format: 'xlsx', sheet_name: 'Notas' });
  });

  it('arquivo .xls antigo e opções inválidas são recusados com mensagem', async () => {
    const xls = await analyze(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), {}, 'antigo.xls');
    assert.equal(xls.status, 422);
    assert.match(xls.body.error, /\.xls/);
    const badRule = await analyze('Nome\nAna', { rule: { groups: [{ conditions: [{ kind: 'nope' }] }] } });
    assert.equal(badRule.status, 422);
    assert.match(badRule.body.error, /regra de seleção/);
    const noFile = await t.call('/api/imports/analyze', { method: 'POST', token: admin, body: new FormData() });
    assert.equal(noFile.status, 400);
  });

  it('template do curso (T10): sem template bloqueia; coluna exigida ausente ou vazia e texto que não cabe vão para revisar', async () => {
    const libras = await post('/api/courses', { name: 'Libras Básico', defaultHours: 20, defaultModality: 'in_person' });
    const turma = await post(`/api/courses/${libras.id}/editions`, { name: 'Turma A', startsOn: '2026-11-01', endsOn: '2026-11-30' });
    assert.equal(libras.template?.published, true); // linked to the default template on creation

    // A template that prints the CPF, from a spreadsheet column (no default).
    const style = { fontFamily: 'Montserrat', fontSize: 14, color: '#333333' };
    const document = {
      schemaVersion: 1,
      variables: [{ name: 'cpf', label: 'CPF', source: { kind: 'column', column: 'CPF' } }],
      pages: [
        {
          id: 'p1',
          elements: [
            {
              id: 'texto',
              name: 'Texto',
              type: 'text',
              x: 60,
              y: 100,
              width: 700,
              height: 80,
              style,
              paragraphs: [{ runs: [{ variable: 'nome' }, { text: ', CPF ' }, { variable: 'cpf' }] }],
            },
          ],
        },
      ],
    };
    const template = await post('/api/templates', { name: 'Com CPF', document });
    const published = await t.call(`/api/templates/${template.id}/publish`, { method: 'POST', token: admin, json: {} });
    assert.equal(published.status, 201, JSON.stringify(published.body));
    const link = await t.call(`/api/courses/${libras.id}/template`, { method: 'PUT', token: admin, json: { templateId: template.id } });
    assert.equal(link.status, 200, JSON.stringify(link.body));
    const options = { courseId: libras.id, editions: { [libras.id]: turma.id }, saveRule: false };

    const noColumn = (await analyze('Nome\nAna Souza\nBia Reis', options)).body;
    assert.deepEqual(noColumn.courses[0].template, { id: template.id, name: 'Com CPF', version: 1 });
    assert.deepEqual(noColumn.courses[0].requiredColumns, [{ variable: 'cpf', column: 'CPF', optional: false, present: false }]);
    assert.ok(noColumn.warnings.some((w: string) => w.includes('não tem a coluna "CPF"')));
    assert.ok(noColumn.rows.every((r: any) => r.status === 'review' && r.reason.includes('{cpf}')));
    assert.equal(noColumn.canImport, false);

    const withColumn = (await analyze('Nome;CPF\nAna Souza;123.456.789-00\nBia Reis;', options)).body;
    assert.equal(withColumn.courses[0].requiredColumns[0].present, true);
    assert.equal(withColumn.rows[0].status, 'receive');
    assert.equal(withColumn.rows[1].status, 'review');
    assert.match(withColumn.rows[1].reason, /\{cpf\} está vazia/);

    // Default template: a name too long for the box.
    await t.call(`/api/courses/${libras.id}/template`, { method: 'PUT', token: admin, json: { templateId: libras.template.id } });
    const longName = 'Maria Aparecida dos Santos Cavalcante de Albuquerque Figueiredo Bragança Orleans e Silva '.repeat(4).trim();
    const long = (await analyze(`Nome\n${longName}\nAna Souza`, options)).body;
    assert.equal(long.rows[0].status, 'review');
    assert.match(long.rows[0].reason, /não cabe/);
    assert.equal(long.rows[1].status, 'receive');

    // No template at all.
    await t.call(`/api/courses/${libras.id}/template`, { method: 'PUT', token: admin, json: { templateId: null } });
    const none = (await analyze('Nome\nAna Souza', options)).body;
    assert.match(none.courses[0].problem, /não tem template/);
    assert.equal(none.rows[0].status, 'review');
    assert.equal(none.canImport, false);
  });
});
