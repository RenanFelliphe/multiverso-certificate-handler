import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { polygonPoints } from './geometry';

describe('polígonos', () => {
  it('quatro lados ocupam a caixa inteira (quadrado, não losango)', () => {
    assert.deepEqual(polygonPoints(4, 100, 60), [
      [0, 0],
      [100, 0],
      [100, 60],
      [0, 60],
    ]);
  });

  it('os outros começam pelo vértice de cima', () => {
    const triangle = polygonPoints(3, 100, 100);
    assert.equal(triangle.length, 3);
    assert.deepEqual(triangle[0], [50, 0]);
  });
});
