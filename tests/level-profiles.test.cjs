const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const { buildSineBands, buildShockBands, sineCrossover } = require('../calculations.js');

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12, `${actual} ≠ ${expected}`);
}

test('exposes band builders and sine crossover to a browser classic script', () => {
  const script = fs.readFileSync(require.resolve('../calculations.js'), 'utf8');
  const browser = vm.createContext({});
  vm.runInContext(script, browser);
  assert.equal(typeof browser.VibrationConversions.buildSineBands, 'function');
  assert.equal(typeof browser.VibrationConversions.buildShockBands, 'function');
  closeTo(browser.VibrationConversions.sineCrossover(6.25, 10), 19.93611181315085);
});

test('sine crossover uses zero-to-peak millimeters and g and does not snap to a band boundary', () => {
  closeTo(sineCrossover(6.25, 10), 19.93611181315085);
  closeTo(sineCrossover(6.210133659788323, 10), 20);
  closeTo(sineCrossover(0.25, 2.5), 49.84027953287712);
});

test('sine crossover has no unique positive frequency for zero peaks and rejects invalid inputs', () => {
  assert.equal(sineCrossover(0, 10), null);
  assert.equal(sineCrossover(1, 0), null);
  assert.equal(sineCrossover(0, 0), null);
  for (const invalid of [-1, Infinity, NaN, '2', null, undefined]) {
    assert.throws(() => sineCrossover(invalid, 0), { name: 'RangeError', message: /位移峰值/ });
    assert.throws(() => sineCrossover(0, invalid), { name: 'RangeError', message: /加速度峰值/ });
  }
});

test('sine crossover avoids intermediate overflow and underflow and rejects unrepresentable results', () => {
  closeTo(sineCrossover(1e-200, 1e200), 1.5760880254336461e201);
  closeTo(sineCrossover(1e308, 1e-308), 1.5760880254336461e-307);
  closeTo(sineCrossover(Number.MIN_VALUE, Number.MIN_VALUE), 15.760880254336461);
  assert.ok(sineCrossover(Number.MAX_VALUE, Number.MIN_VALUE) > 0);
  assert.throws(() => sineCrossover(Number.MIN_VALUE, Number.MAX_VALUE), { name: 'RangeError', message: /超出/ });
});

test('preserves the specified units and endpoint levels of the sine acceptance curve', () => {
  const bands = Object.freeze([
    Object.freeze({ startFrequency: 20, endFrequency: 100, value: 10, unit: 'g' }),
    Object.freeze({ startFrequency: 7, endFrequency: 20, value: 6.25, unit: 'mm' }),
  ]);
  const { segments: [lower, upper] } = buildSineBands(bands);
  assert.deepEqual([lower.row, lower.startFrequency, lower.endFrequency, lower.startMm, lower.endMm],
    [1, 7, 20, 6.25, 6.25]);
  closeTo(lower.startG, 1.232863963874969);
  closeTo(lower.endG, 10.064195623469136);
  assert.deepEqual([upper.row, upper.startFrequency, upper.endFrequency, upper.startG, upper.endG],
    [0, 20, 100, 10, 10]);
  closeTo(upper.startMm, 6.210133659788323);
  closeTo(upper.endMm, 0.24840534639153294);
});

test('sine retains zero levels in either unit and allows frequency gaps', () => {
  const { segments } = buildSineBands([
    { startFrequency: 10, endFrequency: 15, value: 0, unit: 'mm' },
    { startFrequency: 20, endFrequency: 25, value: 0, unit: 'g' },
  ]);
  assert.deepEqual(segments, [
    { row: 0, startFrequency: 10, endFrequency: 15, startG: 0, endG: 0, startMm: 0, endMm: 0 },
    { row: 1, startFrequency: 20, endFrequency: 25, startG: 0, endG: 0, startMm: 0, endMm: 0 },
  ]);
});

test('anchors the documented shock slope at the touching high-frequency plateau', () => {
  const bands = Object.freeze([
    Object.freeze({ startFrequency: 800, endFrequency: 3000, value: 900, unit: 'g' }),
    Object.freeze({ startFrequency: 100, endFrequency: 800, value: 8, unit: 'db' }),
  ]);
  const { segments: [lower, upper] } = buildShockBands(bands);
  assert.equal(lower.row, 1);
  assert.equal(lower.slopeDb, 8);
  closeTo(lower.startG, 56.786161003217394);
  assert.equal(lower.endG, 900);
  assert.deepEqual(upper, { row: 0, startFrequency: 800, endFrequency: 3000, startG: 900, endG: 900, slopeDb: 0 });
});

test('derives the slope between entered endpoints and supplies either endpoint as a reference', () => {
  const { segments } = buildShockBands([
    { startFrequency: 400, endFrequency: 800, value: 20, unit: 'g' },
    { startFrequency: 200, endFrequency: 400, value: 1, unit: 'bel' },
    { startFrequency: 100, endFrequency: 200, value: 10, endValue: 5, unit: 'gEndpoints' },
    { startFrequency: 50, endFrequency: 100, value: 6, unit: 'db' },
  ]);
  assert.deepEqual(segments.map(({ row }) => row), [3, 2, 1, 0]);
  closeTo(segments[0].startG, 5.011872336272723);
  assert.equal(segments[0].endG, 10);
  assert.equal(segments[1].startG, 10);
  assert.equal(segments[1].endG, 5);
  closeTo(segments[1].slopeDb, -6.020599913279624);
  assert.equal(segments[2].slopeDb, 10);
  assert.equal(segments[2].startG, 5);
  closeTo(segments[2].endG, 15.811388300841897);
  assert.equal(segments[3].startG, 20);
});

test('propagates through touching shock slopes, including a zero slope', () => {
  const { segments } = buildShockBands([
    { startFrequency: 20, endFrequency: 40, value: 0, unit: 'db' },
    { startFrequency: 10, endFrequency: 20, value: -2, unit: 'bel' },
    { startFrequency: 40, endFrequency: 80, value: 20, unit: 'db' },
    { startFrequency: 80, endFrequency: 160, value: 10, unit: 'g' },
  ]);
  assert.deepEqual(segments.map(({ startG, endG, slopeDb }) => [startG, endG, slopeDb]),
    [[10, 1, -20], [1, 1, 0], [1, 10, 20], [10, 10, 0]]);
});

test('reports an unresolved shock slope on its original row across a gap', () => {
  const plateau = { startFrequency: 51, endFrequency: 80, value: 5, unit: 'g' };
  const slope = { startFrequency: 20, endFrequency: 50, value: 0, unit: 'db' };
  assert.throws(() => buildShockBands([plateau, slope]), {
    name: 'RangeError', code: 'MISSING_SHOCK_REFERENCE', row: 1, field: 'value', message: /第 2 行.*相接/,
  });
  const profile = buildShockBands([plateau, { ...slope, value: 4, unit: 'g' }]);
  assert.equal(profile.segments[0].endFrequency, 50);
  assert.equal(profile.segments[1].startFrequency, 51);
});

test('validates each band and reports overlap using original row numbers', () => {
  const flat = { startFrequency: 100, endFrequency: 200, value: 10, unit: 'g' };
  for (const build of [buildSineBands, buildShockBands]) {
    assert.throws(() => build([]), { name: 'RangeError', message: /频段/ });
    assert.throws(() => build([flat, { ...flat, startFrequency: 0 }]), { name: 'RangeError', row: 1, field: 'startFrequency' });
    assert.throws(() => build([flat, { ...flat, endFrequency: 100 }]), { name: 'RangeError', row: 1, field: 'endFrequency' });
    assert.throws(() => build([flat, { ...flat, endFrequency: Infinity }]), { name: 'RangeError', row: 1, field: 'endFrequency' });
    assert.throws(() => build([flat, { ...flat, unit: 'Hz' }]), { name: 'RangeError', row: 1, field: 'unit' });
    assert.throws(() => build([flat, { ...flat, value: -1 }]), { name: 'RangeError', row: 1, field: 'value' });
    assert.throws(() => build([flat, { ...flat, startFrequency: 80, endFrequency: 101 }]), {
      name: 'RangeError', row: 0, field: 'startFrequency', message: /第 1 行.*第 2 行.*重叠/,
    });
  }
  assert.throws(() => buildShockBands([{ ...flat, value: 0 }]), { name: 'RangeError', row: 0, field: 'value' });
  assert.throws(() => buildShockBands([{ ...flat, unit: 'gEndpoints', endValue: 0 }]), {
    name: 'RangeError', row: 0, field: 'endValue',
  });
  assert.throws(() => buildShockBands([{ ...flat, value: NaN, unit: 'db' }]), {
    name: 'RangeError', row: 0, field: 'value',
  });
});

test('reports out-of-range endpoint calculations and converted shock slope on the input row', () => {
  assert.throws(() => buildSineBands([{ startFrequency: 10, endFrequency: 1e300, value: 1, unit: 'mm' }]), {
    name: 'RangeError', row: 0, field: 'value', message: /超出.*范围/,
  });
  const slope = { startFrequency: 100, endFrequency: 200, value: 8000, unit: 'db' };
  const anchor = { startFrequency: 50, endFrequency: 100, value: 10, unit: 'g' };
  assert.throws(() => buildShockBands([slope, anchor]), {
    name: 'RangeError', row: 0, field: 'value', message: /超出.*范围/,
  });
  assert.throws(() => buildShockBands([{ ...slope, value: 1e308, unit: 'bel' }]), {
    name: 'RangeError', row: 0, field: 'value', message: /超出.*范围/,
  });
});
