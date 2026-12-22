// The json/jsonb serializer of the real driver (db.ts). The tests run on
// PGlite, which never goes through it — this pins the behavior that broke
// on Supabase: JSON already stringified must not be stringified again.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { serializeJsonParam } from './db';

describe('db: parâmetros json/jsonb', () => {
  it('texto JSON passa como está (não vira string JSON)', () => {
    const text = JSON.stringify({ a: 1, b: ['x'] });
    assert.equal(serializeJsonParam(text), text);
  });

  it('objetos e listas são convertidos', () => {
    assert.equal(serializeJsonParam({ a: 1 }), '{"a":1}');
    assert.equal(serializeJsonParam([1, 2]), '[1,2]');
    assert.equal(serializeJsonParam(null), 'null');
  });
});
