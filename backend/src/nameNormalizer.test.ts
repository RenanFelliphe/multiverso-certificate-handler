import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, courseKey, formatPersonName, nameKey } from './nameNormalizer';

test('nameKey: same person regardless of case, accents, spacing and junk', () => {
  const variants = [
    'Cláudia Cristina da Silva',
    '  CLAUDIA   CRISTINA DA SILVA ',
    'cláudia cristina da silva.',
    'Cláudia Cristina da Silva 2',
    'Cláudia, Cristina da Silva!',
    'Cláudia Cristina da Silva', // decomposed accent (NFD), common in macOS exports
  ];
  for (const v of variants) {
    assert.equal(nameKey(v), 'claudia cristina da silva', v);
  }
});

test('nameKey: accents and special letters', () => {
  assert.equal(nameKey('João Conceição Ümit'), 'joao conceicao umit');
  assert.equal(nameKey('Strauß Søren Łukasz'), 'strauss soren lukasz');
  assert.equal(nameKey('Pâmella Vieira Netto Alves'), 'pamella vieira netto alves');
});

test('nameKey: keeps hyphens and apostrophes, normalizing look-alikes', () => {
  assert.equal(nameKey('Ana–Maria D’Ávila'), "ana-maria d'avila");
  assert.equal(nameKey('Ana - Maria d ´ Ávila'), "ana-maria d'avila");
  assert.equal(nameKey("Ana--Maria D''Ávila"), "ana-maria d'avila");
});

test('nameKey: dangling separators and nothing usable', () => {
  assert.equal(nameKey("- Maria ' -"), 'maria');
  assert.equal(nameKey('123 ... !!'), '');
  assert.equal(nameKey('   '), '');
  assert.equal(nameKey('Maria 😀 Souza'), 'maria souza');
});

test('formatPersonName: capitalization with lowercase connectors', () => {
  assert.equal(formatPersonName('CLÁUDIA CRISTINA DA SILVA'), 'Cláudia Cristina da Silva');
  assert.equal(formatPersonName('maria das graças e souza'), 'Maria das Graças e Souza');
  assert.equal(formatPersonName('JOSÉ DOS SANTOS DE OLIVEIRA'), 'José dos Santos de Oliveira');
  assert.equal(formatPersonName('ludwig van beethoven'), 'Ludwig van Beethoven');
});

test('formatPersonName: connector as first word is capitalized', () => {
  assert.equal(formatPersonName('de souza, maria'), 'De Souza Maria');
});

test('formatPersonName: compounds and Roman numerals', () => {
  assert.equal(formatPersonName("ana-maria d'ávila"), "Ana-Maria D'Ávila");
  assert.equal(formatPersonName("JOHN O'CONNOR"), "John O'Connor");
  assert.equal(formatPersonName('pedro alves ii'), 'Pedro Alves II');
  assert.equal(formatPersonName('Pedro Alves III'), 'Pedro Alves III');
});

test('formatPersonName: keeps accents, removes junk', () => {
  assert.equal(formatPersonName('  otávia   vieira machado lima 2. '), 'Otávia Vieira Machado Lima');
});

test('formatPersonName and nameKey agree on identity', () => {
  const raw = '  mATHEUS de CASTRO rodrigues MENEZES ';
  assert.equal(nameKey(formatPersonName(raw)), nameKey(raw));
});

test('cleanName keeps letters of any alphabet', () => {
  assert.equal(cleanName('Zoë Ñúñez'), 'Zoë Ñúñez');
});

test('courseKey: keeps digits, ignores case/accents/punctuation', () => {
  assert.equal(courseKey('Fluência  Inteligência Artificial'), 'fluencia inteligencia artificial');
  assert.equal(courseKey('FLUENCIA INTELIGENCIA ARTIFICIAL.'), 'fluencia inteligencia artificial');
  assert.equal(courseKey('Excel - Módulo 2'), 'excel modulo 2');
});
