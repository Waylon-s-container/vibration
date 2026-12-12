const assert = require('node:assert/strict');
const test = require('node:test');

const { buildSineBands, integratePsdBands } = require('../calculations.js');
const { domains, levelsAt, intersectsView, viewRange } = require('../plot.js');

function randomProfile(startFrequency) {
  return integratePsdBands([
    { startFrequency, endFrequency: 50, value: 6, unit: 'db' },
    { startFrequency: 50, endFrequency: 800, value: 0.25, unit: 'g2' },
    { startFrequency: 800, endFrequency: 2000, value: -6, unit: 'db' },
  ]);
}

test('the 10–2000 Hz random vibration profile matches the reference RMS, breakpoints and log axes', () => {
  const { segments, rmsG } = randomProfile(10);
  assert.equal(rmsG.toFixed(7), '17.6624625');
  const expected = ['1.0110745e-2', '2.5000000e-1', '2.5000000e-1', '4.0251600e-2'];
  const readings = [10, 50, 800, 2000].flatMap(frequency => levelsAt(segments, frequency));
  assert.deepEqual(readings.map(value => value.toExponential(7)), expected);
  const { min, max, low, high } = domains({ kind: 'psdProfile', series: [{ segments }] });
  assert.deepEqual([min, max, low, high].map(power => 10 ** power), [1, 10000, 0.01, 1]);
});

test('starting at 20 Hz shortens only the rising slope on the same PSD axes', () => {
  const { segments, rmsG } = randomProfile(20);
  assert.equal(rmsG.toFixed(7), '17.6558037');
  assert.deepEqual(levelsAt(segments, 10), []);
  assert.equal(levelsAt(segments, 20)[0].toExponential(7), '4.0251600e-2');
  assert.deepEqual(levelsAt(segments, 20), levelsAt(segments, 2000));
  const { min, max, low, high } = domains({ kind: 'psdProfile', series: [{ segments }] });
  assert.deepEqual([min, max, low, high].map(power => 10 ** power), [1, 10000, 0.01, 1]);
});

test('a narrow flat PSD band stays visible without stretching its axes over whole decades', () => {
  const { segments } = integratePsdBands([{ startFrequency: 999, endFrequency: 1001, value: 0.1, unit: 'g2' }]);
  const { min, max, low, high } = domains({ kind: 'psdProfile', series: [{ segments }] });
  assert.ok(min < Math.log10(999) && max > Math.log10(1001) && max - min < 0.002);
  assert.ok(low < -1 && high > -1);
});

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
