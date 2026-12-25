// Google Fonts search and import, with a fake Google (no network): the
// catalog answer and the font files come from the repository's fonts.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startTestApp, type TestApp } from '../testing/testApp';
import { googleFonts } from './googleFonts';
import { BUILTIN_FONT_DIR } from './resources';

const font = (file: string) => new Uint8Array(fs.readFileSync(path.join(BUILTIN_FONT_DIR, file)));

const CATALOG = {
  items: [
    {
      family: 'Roboto',
      category: 'sans-serif',
      files: { regular: 'http://fonts.test/roboto-400.ttf', '700': 'http://fonts.test/roboto-700.ttf', '300': 'http://fonts.test/roboto-300.ttf' },
      menu: 'http://fonts.test/roboto-menu.ttf',
    },
    { family: 'Roboto Slab', category: 'serif', files: { regular: 'http://fonts.test/slab-400.ttf' }, menu: 'http://fonts.test/slab-menu.ttf' },
    { family: 'Só Fina', category: 'display', files: { '300': 'http://fonts.test/fina-300.ttf' } },
    { family: 'Lato', category: 'sans-serif', files: { regular: 'http://fonts.test/lato-400.ttf' } },
  ],
};

function fakeGoogle() {
  const requested: string[] = [];
  const fetcher = async (url: string) => {
    requested.push(url);
    if (url.startsWith('https://www.googleapis.com/webfonts/v1/webfonts')) return Response.json(CATALOG);
    if (url === 'https://fonts.test/roboto-400.ttf' || url === 'https://fonts.test/roboto-menu.ttf') return new Response(font('Montserrat-Regular.ttf'));
    if (url === 'https://fonts.test/roboto-700.ttf') return new Response(font('Montserrat-Bold.ttf'));
    return new Response('não', { status: 404 });
  };
  return { google: googleFonts({ apiKey: 'chave', fetcher }), requested };
}

describe('Google Fonts', () => {
  let t: TestApp;
  let admin: string;
  let requested: string[];

  before(async () => {
    const fake = fakeGoogle();
    requested = fake.requested;
    t = await startTestApp({ googleFonts: fake.google });
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
  });
  after(() => t.close());

  it('busca sem acento ou maiúscula; o nome que começa com o termo vem primeiro; variações exatas', async () => {
    const res = await t.call('/api/fonts/google?q=ROBOTO', { token: admin });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.enabled, true);
    assert.deepEqual(
      res.body.items.map((f: { family: string }) => f.family),
      ['Roboto', 'Roboto Slab']
    );
    // 300 is not a template variant; 700 is the bold
    assert.deepEqual(res.body.items[0].variants, { regular: true, bold: true, italic: false, boldItalic: false });
    assert.equal((await t.call('/api/fonts/google?q=so%20fina', { token: admin })).body.items[0].family, 'Só Fina');
    assert.equal((await t.call('/api/fonts/google?category=serif', { token: admin })).body.total, 1);
    // a family already registered is marked
    const lato = (await t.call('/api/fonts/google?q=lato', { token: admin })).body.items[0];
    assert.equal(lato.registered, true);
    // the catalog is read once
    assert.equal(requested.filter((u) => u.includes('googleapis')).length, 1);
  });

  it('importa a família com as variações que ela tem; auditado; repetida → 409; sem regular → 422', async () => {
    const res = await t.call('/api/fonts/google', { method: 'POST', token: admin, json: { family: 'roboto' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.family, 'Roboto');
    assert.deepEqual(res.body.variants, { regular: true, bold: true, italic: false, boldItalic: false });
    const [audit] = await t.db.query<{ action: string; details: { source: string } }>(
      `select action, details from public.audit_log where entity_id = $1`,
      [res.body.id]
    );
    assert.equal(audit.action, 'font.import');
    assert.equal(audit.details.source, 'google_fonts');
    const file = await t.call(`/api/fonts/${res.body.id}/files/bold`, { token: admin });
    assert.equal(file.status, 200);

    assert.equal((await t.call('/api/fonts/google', { method: 'POST', token: admin, json: { family: 'Roboto' } })).status, 409);
    const thin = await t.call('/api/fonts/google', { method: 'POST', token: admin, json: { family: 'Só Fina' } });
    assert.equal(thin.status, 422);
    assert.match(thin.body.error, /regular/);
    assert.equal((await t.call('/api/fonts/google', { method: 'POST', token: admin, json: { family: 'Nenhuma' } })).status, 404);
  });

  it('prévia do nome na própria fonte', async () => {
    const res = await fetch(`${t.url}/api/fonts/google/preview?family=Roboto`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'font/ttf');
  });
});

describe('Google Fonts sem chave', () => {
  let t: TestApp;
  let admin: string;
  before(async () => {
    t = await startTestApp();
    admin = t.login(await t.db.createUser({ role: 'admin' }));
  });
  after(() => t.close());

  it('a busca diz que está desligada; importar → 503', async () => {
    assert.deepEqual((await t.call('/api/fonts/google?q=x', { token: admin })).body, { enabled: false, total: 0, items: [] });
    assert.equal((await t.call('/api/fonts/google', { method: 'POST', token: admin, json: { family: 'Roboto' } })).status, 503);
  });
});
