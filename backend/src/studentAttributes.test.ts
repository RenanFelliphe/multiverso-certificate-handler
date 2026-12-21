import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseBirthDate,
  parseCity,
  parseEducationLevel,
  parseGender,
  parsePhone,
  parseState,
} from './studentAttributes';

const value = <T>(p: { value: T | null; invalid?: boolean }) => (p.invalid ? 'INVALID' : p.value);

describe('atributos do aluno', () => {
  it('vazio é vazio (não inválido)', () => {
    for (const parse of [parseCity, parseState, parsePhone, parseBirthDate, parseGender, parseEducationLevel]) {
      assert.equal(value(parse('  ')), null);
      assert.equal(value(parse(null)), null);
    }
  });

  it('cidade no padrão dos nomes', () => {
    assert.equal(value(parseCity('  CATAGUASES ')), 'Cataguases');
    assert.equal(value(parseCity('são joão del rei')), 'São João del Rei');
    assert.equal(value(parseCity('123')), 'INVALID');
  });

  it('UF: sigla ou nome por extenso', () => {
    assert.equal(value(parseState('mg')), 'MG');
    assert.equal(value(parseState('Minas Gerais')), 'MG');
    assert.equal(value(parseState('SÃO PAULO')), 'SP');
    assert.equal(value(parseState('Rio Grande do Sul')), 'RS');
    assert.equal(value(parseState('XX')), 'INVALID');
  });

  it('telefone: só dígitos', () => {
    assert.equal(value(parsePhone('(32) 9 9999-1234')), '32999991234');
    assert.equal(value(parsePhone('+55 32 99999-1234')), '5532999991234');
    assert.equal(value(parsePhone('123')), 'INVALID');
  });

  it('nascimento: AAAA-MM-DD ou DD/MM/AAAA, entre 1900 e hoje', () => {
    const today = new Date('2026-12-21T12:00:00Z');
    assert.equal(value(parseBirthDate('7/8/2001', today)), '2001-08-07');
    assert.equal(value(parseBirthDate('2001-08-07', today)), '2001-08-07');
    assert.equal(value(parseBirthDate('31/02/2001', today)), 'INVALID');
    assert.equal(value(parseBirthDate('01/01/1899', today)), 'INVALID');
    assert.equal(value(parseBirthDate('22/12/2026', today)), 'INVALID');
  });

  it('gênero', () => {
    assert.equal(value(parseGender('Feminino')), 'female');
    assert.equal(value(parseGender('M')), 'male');
    assert.equal(value(parseGender('Não binário')), 'non_binary');
    assert.equal(value(parseGender('Prefiro não informar')), 'not_informed');
    assert.equal(value(parseGender('other')), 'other');
    assert.equal(value(parseGender('talvez')), 'INVALID');
  });

  it('escolaridade', () => {
    assert.equal(value(parseEducationLevel('Ensino Fundamental Incompleto')), 'elementary_incomplete');
    assert.equal(value(parseEducationLevel('fundamental completo')), 'elementary');
    assert.equal(value(parseEducationLevel('Ensino médio (cursando)')), 'high_school_incomplete');
    assert.equal(value(parseEducationLevel('Ensino Médio Completo')), 'high_school');
    assert.equal(value(parseEducationLevel('Técnico')), 'high_school');
    assert.equal(value(parseEducationLevel('Superior incompleto')), 'higher_incomplete');
    assert.equal(value(parseEducationLevel('Graduação')), 'higher');
    assert.equal(value(parseEducationLevel('Pós-graduação')), 'postgraduate');
    assert.equal(value(parseEducationLevel('Pós-graduação incompleta')), 'higher');
    assert.equal(value(parseEducationLevel('Mestrado')), 'postgraduate');
    assert.equal(value(parseEducationLevel('postgraduate')), 'postgraduate');
    assert.equal(value(parseEducationLevel('nenhuma')), 'INVALID');
  });
});
