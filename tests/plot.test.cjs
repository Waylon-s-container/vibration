const assert = require('node:assert/strict');
const test = require('node:test');

const { buildSineBands } = require('../calculations.js');
const { levelsAt, intersectsView, viewRange } = require('../plot.js');

test('reads power-law values at arbitrary frequencies and preserves a jump at a shared endpoint', () => {
  const { segments } = buildSineBands([
    { startFrequency: 7, endFrequency: 20, value: 6.25, unit: 'mm' },
    { startFrequency: 20, endFrequency: 100, value: 10, unit: 'g' },
  ]);
  const profile = segments.map(({ startG, endG, ...band }) => ({ ...band, startLevel: startG, endLevel: endG }));
  const [first] = profile;
  const [actual] = levelsAt(profile, 14);
  assert.ok(Math.abs(actual - first.startLevel * 4) < 1e-12);
  assert.deepEqual(levelsAt(profile, 20), [first.endLevel, 10]);
  assert.deepEqual(levelsAt(profile, 100), [10]);
});

test('distinguishes an uncovered interval from a zero plateau and de-duplicates continuous endpoints', () => {
  const profile = [
    { startFrequency: 10, endFrequency: 20, startLevel: 0, endLevel: 0 },
    { startFrequency: 30, endFrequency: 60, startLevel: 4, endLevel: 1 },
    { startFrequency: 60, endFrequency: 70, startLevel: 1, endLevel: 1 },
  ];
  assert.deepEqual(levelsAt(profile, 9), []);
  assert.deepEqual(levelsAt(profile, 15), [0]);
  assert.deepEqual(levelsAt(profile, 25), []);
  assert.deepEqual(levelsAt(profile, 60), [1]);
  assert.deepEqual(levelsAt(profile, 71), []);
  assert.ok(Math.abs(levelsAt(profile, 40)[0] - 2.25) < 1e-12);
});

test('interpolates in log space without overflowing a ratio of finite endpoints', () => {
  const profile = [{ startFrequency: 1e-200, endFrequency: 1e200, startLevel: 1e200, endLevel: 1e-200 }];
  assert.deepEqual(levelsAt(profile, 1), [1]);
});

test('a gap only empties the plot if every visible curve misses the frequency window', () => {
  const view = { min: Math.log10(50), max: Math.log10(500) };
  const gap = [{ startFrequency: 10, endFrequency: 20 }, { startFrequency: 1000, endFrequency: 2000 }];
  const spanning = [{ startFrequency: 10, endFrequency: 2000 }];
  assert.equal(intersectsView(gap, view), false);
  assert.equal(intersectsView(spanning, view), true);
  assert.equal(intersectsView([{ startFrequency: 500, endFrequency: 800 }], view), true);
  assert.equal(intersectsView([{ startFrequency: 100, endFrequency: 200 }], view), true);
});

test('export window labels retain separate bounds even at extreme or tightly zoomed frequencies', () => {
  assert.equal(viewRange({ min: 1, max: 3 }), '10–1000 Hz');
  assert.equal(viewRange({ min: -360, max: 340 }), '1e-360–1e340 Hz');
  const [lower, upper] = viewRange({ min: 2, max: 2 + 1e-11 }).replace(' Hz', '').split('–');
  assert.ok(Number(upper) > Number(lower));
});
