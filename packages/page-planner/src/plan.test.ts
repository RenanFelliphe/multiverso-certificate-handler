import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  certisignPreset,
  compactPages,
  dedupeNames,
  nameFiles,
  parseRanges,
  parseSplitConfig,
  planSplit,
  resolveDetections,
  resolveRoles,
  rolesToRules,
  rulesForPreset,
} from './index.js';
import type { PageRule, SplitConfig } from './index.js';

const base = (patch: Partial<SplitConfig> = {}): SplitConfig => ({
  rules: [],
  mode: { kind: 'single' },
  output: 'zip',
  naming: { kind: 'pages' },
  ...patch,
});

const attach = (page: number | string, extra: Partial<PageRule> = {}): PageRule => ({
  select: { kind: 'pages', from: page as never },
  role: 'attach',
  ...extra,
});

const pagesOf = (config: SplitConfig, total: number) => planSplit(total, config).files.map((f) => f.pages);
const labelsOf = (config: SplitConfig, total: number) => planSplit(total, config).files.map((f) => f.label);

/** Texts of a signed PDF: certificates, then `tail` protocol pages, then the QR page (no text). */
function signedTexts(certificates: number, protocolPages: number): string[] {
  const texts: string[] = [];
  for (let i = 1; i <= certificates; i += 1) {
    texts.push(`Certificamos que Aluno ${i} concluiu o curso Curso X, com carga horária de 8 horas`);
  }
  for (let i = 0; i < protocolPages; i += 1) {
    texts.push(i === 0 ? 'PROTOCOLO   DE\nASSINATURA(S)\nO documento acima foi proposto...' : 'Assinaturas (continuação)');
  }
  texts.push('');
  return texts;
}

describe('planSplit — exemplo do design (5 páginas, a 4 anexada depois)', () => {
  it('sem arquivo próprio: 1+4 · 2+4 · 3+4 · 5+4', () => {
    const config = base({ rules: [attach(4)] });
    assert.deepEqual(labelsOf(config, 5), ['1+4', '2+4', '3+4', '5+4']);
    assert.deepEqual(pagesOf(config, 5), [[1, 4], [2, 4], [3, 4], [5, 4]]);
  });

  it('com arquivo próprio: 1+4 · 2+4 · 3+4 · 4 · 5+4', () => {
    const plan = planSplit(5, base({ rules: [attach(4, { ownFile: true })] }));
    assert.deepEqual(plan.files.map((f) => f.label), ['1+4', '2+4', '3+4', '4', '5+4']);
    assert.equal(plan.files[3].kind, 'attached');
    assert.deepEqual(plan.files.map((f) => f.n), [1, 2, 3, 4, 5]);
  });
});

describe('planSplit — anexadas', () => {
  it('antes do conteúdo', () => {
    assert.deepEqual(pagesOf(base({ rules: [attach(1, { position: 'before' })] }), 3), [[1, 2], [1, 3]]);
  });

  it('várias anexadas, antes e depois, na ordem original', () => {
    const config = base({
      rules: [attach(6, { position: 'before' }), attach(1, { position: 'before' }), attach(5), attach(4)],
    });
    assert.deepEqual(pagesOf(config, 6), [[1, 6, 2, 4, 5], [1, 6, 3, 4, 5]]);
    assert.deepEqual(labelsOf(config, 6), ['1,6+2+4-5', '1,6+3+4-5']);
  });

  it('referência relativa: últimas 2 páginas', () => {
    const config = base({ rules: [{ select: { kind: 'pages', from: 'last-1', to: 'last' }, role: 'attach' }] });
    assert.deepEqual(pagesOf(config, 4), [[1, 3, 4], [2, 3, 4]]);
    assert.deepEqual(pagesOf(config, 6), [[1, 5, 6], [2, 5, 6], [3, 5, 6], [4, 5, 6]]);
  });
});

describe('planSplit — modos', () => {
  it('a cada N com sobra (7 páginas, N=2)', () => {
    const plan = planSplit(7, base({ mode: { kind: 'everyN', n: 2 } }));
    assert.deepEqual(plan.files.map((f) => f.pages), [[1, 2], [3, 4], [5, 6], [7]]);
    assert.equal(plan.warnings.length, 1);
    assert.match(plan.warnings[0], /sobraram/);
  });

  it('a cada N sem sobra não avisa', () => {
    const plan = planSplit(6, base({ mode: { kind: 'everyN', n: 2 } }));
    assert.equal(plan.files.length, 3);
    assert.deepEqual(plan.warnings, []);
  });

  it('a cada N ignora páginas excluídas', () => {
    const config = base({ mode: { kind: 'everyN', n: 2 }, rules: [{ select: { kind: 'pages', from: 2 }, role: 'exclude' }] });
    assert.deepEqual(pagesOf(config, 5), [[1, 3], [4, 5]]);
  });

  it('intervalos personalizados', () => {
    const plan = planSplit(6, base({ mode: { kind: 'ranges', ranges: '1-2, 3, 4-6' } }));
    assert.ok(plan.ok);
    assert.deepEqual(plan.files.map((f) => f.pages), [[1, 2], [3], [4, 5, 6]]);
  });

  it('intervalos: páginas fora de todos os intervalos geram aviso', () => {
    const plan = planSplit(6, base({ mode: { kind: 'ranges', ranges: '1-2; 5' } }));
    assert.ok(plan.ok);
    assert.match(plan.warnings[0], /3-4,6/);
  });

  it('intervalos fora do PDF, invertidos, sobrepostos e com texto inválido', () => {
    assert.match(planSplit(6, base({ mode: { kind: 'ranges', ranges: '1-8' } })).errors[0], /fora do PDF/);
    assert.match(planSplit(6, base({ mode: { kind: 'ranges', ranges: '4-2' } })).errors[0], /invertido/);
    assert.match(planSplit(6, base({ mode: { kind: 'ranges', ranges: '1-3, 3-4' } })).errors[0], /sobrepõem/);
    assert.match(planSplit(6, base({ mode: { kind: 'ranges', ranges: 'a-b' } })).errors[0], /inválido/);
    assert.match(planSplit(6, base({ mode: { kind: 'ranges', ranges: ' ' } })).errors[0], /pelo menos um/);
  });

  it('intervalo com página que não é "Separar" é erro', () => {
    const plan = planSplit(6, base({ mode: { kind: 'ranges', ranges: '1-3' }, rules: [attach(2)] }));
    assert.equal(plan.ok, false);
    assert.match(plan.errors[0], /2/);
  });
});

describe('planSplit — validação', () => {
  it('nenhuma página para separar', () => {
    const plan = planSplit(2, base({ rules: [{ select: { kind: 'pages', from: 1, to: 2 }, role: 'exclude' }] }));
    assert.equal(plan.ok, false);
    assert.deepEqual(plan.files, []);
    assert.match(plan.errors[0], /Separar/);
  });

  it('página fora do PDF', () => {
    const plan = planSplit(3, base({ rules: [attach(9)] }));
    assert.equal(plan.ok, false);
    assert.match(plan.errors[0], /não existe/);
  });

  it('N inválido', () => {
    assert.equal(planSplit(3, base({ mode: { kind: 'everyN', n: 0 } })).ok, false);
  });

  it('PDF sem páginas', () => {
    assert.equal(planSplit(0, base()).ok, false);
  });

  it('seleção detectada não resolvida', () => {
    const plan = planSplit(5, certisignPreset());
    assert.equal(plan.ok, false);
    assert.match(plan.errors[0], /PROTOCOLO DE ASSINATURA/);
  });
});

describe('planSplit — saída PDF único', () => {
  it('remover uma página: 4 excluída → 1-2-3-5', () => {
    const plan = planSplit(5, base({ output: 'single', rules: [{ select: { kind: 'pages', from: 4 }, role: 'exclude' }] }));
    assert.ok(plan.ok);
    assert.deepEqual(plan.singlePages, [1, 2, 3, 5]);
  });

  it('com ZIP, singlePages fica vazio', () => {
    assert.deepEqual(planSplit(3, base()).singlePages, []);
  });
});

describe('Retorno Certisign', () => {
  it('22 páginas (20 certificados + protocolo + QR) → 20 arquivos com as 2 páginas finais', () => {
    const texts = signedTexts(20, 1);
    assert.equal(texts.length, 22);
    const { config, detections } = resolveDetections(certisignPreset(), texts);
    assert.deepEqual(detections[0].pages, { from: 21, to: 22 });
    const plan = planSplit(22, config);
    assert.ok(plan.ok);
    assert.equal(plan.files.length, 20);
    assert.deepEqual(plan.files[0].pages, [1, 21, 22]);
    assert.deepEqual(plan.files[19].pages, [20, 21, 22]);
  });

  it('bloco de tamanho variável: 2 e 3 páginas de protocolo', () => {
    for (const protocolPages of [2, 3]) {
      const texts = signedTexts(5, protocolPages);
      const { config } = resolveDetections(certisignPreset(), texts);
      const plan = planSplit(texts.length, config);
      assert.equal(plan.files.length, 5);
      assert.equal(plan.files[0].pages.length, 1 + protocolPages + 1);
    }
  });

  it('template de 2 folhas', () => {
    const texts = [...signedTexts(6, 1)];
    const { config } = resolveDetections(certisignPreset(2), texts);
    const plan = planSplit(texts.length, config);
    assert.deepEqual(plan.files.map((f) => f.pages), [[1, 2, 7, 8], [3, 4, 7, 8], [5, 6, 7, 8]]);
  });

  it('sem o texto do protocolo, a detecção falha e o plano pede marcação manual', () => {
    const texts = ['a', 'b', 'c'];
    const { config, detections } = resolveDetections(certisignPreset(), texts);
    assert.equal(detections[0].pages, null);
    assert.equal(planSplit(3, config).ok, false);
  });
});

describe('papéis por página', () => {
  it('rolesToRules ↔ resolveRoles', () => {
    const rules: PageRule[] = [
      { select: { kind: 'pages', from: 2, to: 3 }, role: 'exclude' },
      attach(5, { ownFile: true, position: 'before' }),
      attach(6),
    ];
    const { roles } = resolveRoles(6, rules);
    const back = rolesToRules(roles);
    assert.deepEqual(resolveRoles(6, back).roles, roles);
    assert.equal(back.length, 3);
  });

  it('regras posteriores vencem', () => {
    const { roles } = resolveRoles(3, [
      { select: { kind: 'pages', from: 1, to: 3 }, role: 'exclude' },
      { select: { kind: 'pages', from: 2 }, role: 'split' },
    ]);
    assert.deepEqual(roles.map((r) => r.role), ['exclude', 'split', 'exclude']);
  });
});

describe('nomes', () => {
  it('número das páginas', () => {
    const plan = planSplit(4, base({ mode: { kind: 'ranges', ranges: '1, 3-4' } }));
    const { files } = nameFiles(plan, { kind: 'pages' }, { sourceFileName: 'C:\\x\\arquivo.PDF' });
    assert.deepEqual(files.map((f) => f.fileName), ['arquivo-p1.pdf', 'arquivo-p3-4.pdf']);
  });

  it('padrão próprio', () => {
    const plan = planSplit(3, base({ rules: [attach(3)] }));
    const { files } = nameFiles(plan, { kind: 'pattern', pattern: 'Turma Nov - {n} ({paginas})' }, { sourceFileName: 'a.pdf' });
    assert.deepEqual(files.map((f) => f.fileName), ['Turma Nov - 1 (1_3).pdf', 'Turma Nov - 2 (2-3).pdf']);
  });

  it('padrão sem {n} repete o nome e é numerado', () => {
    const plan = planSplit(2, base());
    const { files } = nameFiles(plan, { kind: 'pattern', pattern: 'certificado' }, { sourceFileName: 'a.pdf' });
    assert.deepEqual(files.map((f) => f.fileName), ['certificado-1.pdf', 'certificado-2.pdf']);
  });

  it('reconhecer: nome-curso, repetidos numerados, não reconhecido pelo número da página', () => {
    const plan = planSplit(4, base({ rules: [attach(4, { ownFile: true })] }));
    const who: Record<number, { name: string; course: string } | null> = {
      1: { name: 'Ana Lima', course: 'Excel' },
      2: null,
      3: { name: 'Ana Lima', course: 'Excel' },
    };
    const { files, warnings } = nameFiles(plan, { kind: 'recognize' }, {
      sourceFileName: 'assinado.pdf',
      recognize: (f) => who[f.contentPages[0]] ?? null,
    });
    assert.deepEqual(files.map((f) => f.fileName), [
      'Ana Lima-Excel-1.pdf',
      'assinado-p2.pdf',
      'Ana Lima-Excel-2.pdf',
      'assinado-p4.pdf',
    ]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /página 2\+4/);
  });

  it('dedupeNames ignora maiúsculas', () => {
    assert.deepEqual(dedupeNames(['A', 'a', 'b']), ['A-1.pdf', 'a-2.pdf', 'b.pdf']);
  });
});

describe('utilitários', () => {
  it('compactPages', () => {
    assert.equal(compactPages([1, 2, 3, 5, 7, 8]), '1-3,5,7-8');
    assert.equal(compactPages([]), '');
  });

  it('parseRanges aceita espaços e ponto e vírgula', () => {
    assert.deepEqual(parseRanges(' 1 - 2 ;4', 5).ranges, [[1, 2], [4, 4]]);
  });

  it('parseSplitConfig valida o JSON', () => {
    const ok = parseSplitConfig(JSON.parse(JSON.stringify(certisignPreset(2))));
    assert.ok('config' in ok);
    assert.ok('error' in parseSplitConfig({ rules: [], mode: { kind: 'single' }, output: 'rar', naming: { kind: 'pages' } }));
    assert.ok('error' in parseSplitConfig({ rules: [{ select: { kind: 'pages', from: 0 }, role: 'split' }], mode: { kind: 'single' }, output: 'zip', naming: { kind: 'pages' } }));
    assert.ok('error' in parseSplitConfig(null));
  });
});

describe('reconhecimento pelo template', () => {
  it('lê nome e curso mesmo com quebras de linha em lugares diferentes', async () => {
    const { templateRecognizer } = await import('./index.js');
    const recognize = templateRecognizer('Certificamos que {name} concluiu o curso {course}, com carga horária de {hours} horas.');
    assert.deepEqual(recognize('CERTIFICADO\nCertificamos que Ana\nLima concluiu o\ncurso Excel   Avançado, com carga horária de 8 horas.'), {
      name: 'Ana Lima',
      course: 'Excel Avançado',
    });
    assert.equal(recognize('PROTOCOLO DE ASSINATURA(S)'), null);
  });
});

describe('rulesForPreset', () => {
  // 6 pages: page 1 excluded, 5-6 attached after (the Certisign block)
  const roles = resolveRoles(6, [
    { select: { kind: 'pages', from: 1 }, role: 'exclude' },
    { select: { kind: 'pages', from: 5, to: 6 }, role: 'attach', position: 'after' },
  ]).roles;

  it('números fixos por padrão', () => {
    assert.deepEqual(rulesForPreset(roles).map((r) => r.select), [
      { kind: 'pages', from: 1, to: 1 },
      { kind: 'pages', from: 5, to: 6 },
    ]);
  });

  it('contadas a partir do fim funcionam num PDF de outro tamanho', () => {
    const rules = rulesForPreset(roles, { relative: true });
    assert.deepEqual(rules.map((r) => r.select), [
      { kind: 'pages', from: 'last-5', to: 'last-5' },
      { kind: 'pages', from: 'last-1', to: 'last' },
    ]);
    const other = resolveRoles(9, rules).roles;
    assert.deepEqual(other.filter((r) => r.role === 'attach').map((r) => r.page), [8, 9]);
    assert.equal(other[3].role, 'exclude');
  });

  it('bloco anexado igual ao detectado vira a detecção do Certisign', () => {
    const rules = rulesForPreset(roles, { tail: { from: 5, to: 6 } });
    assert.deepEqual(rules[1], { select: { kind: 'detected', detector: 'certisign-tail' }, role: 'attach', ownFile: false, position: 'after' });
    assert.ok('config' in parseSplitConfig({ ...base(), rules }));
  });
});
