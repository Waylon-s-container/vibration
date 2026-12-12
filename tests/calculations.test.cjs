const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const {
  G0,
  octaveSpan,
  shockLevel,
  shockSlope,
  sineAcceleration,
  sineDisplacement,
  psdLevel,
  psdSlope,
  convertPsd,
  integratePsd,
  integratePsdBands,
} = require('../calculations.js');

function closeTo(actual, expected, relativeTolerance = 1e-12) {
  assert.ok(
    Math.abs(actual - expected) <= Math.abs(expected) * relativeTolerance,
    `Expected ${actual} to be within ${relativeTolerance} relative error of ${expected}`,
  );
}

function rangeError(operation) {
  assert.throws(operation, { name: 'RangeError', message: /[\u3400-\u9fff]/ });
}

test('loads as a classic script without CommonJS', () => {
  const script = fs.readFileSync(require.resolve('../calculations.js'), 'utf8');
  const browser = vm.createContext({});
  vm.runInContext(script, browser);
  assert.equal(browser.VibrationConversions.G0, 9.80665);
  assert.equal(browser.VibrationConversions.octaveSpan(100, 200), 1);
  assert.equal(typeof browser.VibrationConversions.integratePsd, 'function');
  assert.equal(typeof browser.VibrationConversions.integratePsdBands, 'function');
});

test('octave span is signed and retains precision for close frequencies', () => {
  assert.equal(octaveSpan(100, 800), 3);
  assert.equal(octaveSpan(800, 100), -3);
  assert.equal(octaveSpan(50, 50), 0);
  closeTo(octaveSpan(1000, 1000.0000000000001), 1.640154369953238e-16);
  closeTo(octaveSpan(1e-200, 1e200), 1328.771237954945);
});

test('shock calculates document levels using the amplitude decibel ratio', () => {
  const section = { referenceFrequency: 800, targetFrequency: 100, referenceLevel: 900 };
  closeTo(shockLevel({ ...section, slope: 8 }), 56.786161003217394);
  closeTo(shockSlope({ ...section, targetLevel: 56.786161003217394 }), 8);
  closeTo(shockLevel({
    referenceFrequency: 100, targetFrequency: 200, referenceLevel: 10, slope: 6,
  }), 19.952623149688797);
});

test('shock accepts signed bel slopes and converts them in both directions', () => {
  const section = { referenceFrequency: 100, targetFrequency: 400, referenceLevel: 100 };
  closeTo(shockLevel({ ...section, slope: -0.6, slopeUnit: 'bel' }), 25.1188643150958);
  closeTo(shockSlope({ ...section, targetLevel: 25.1188643150958, slopeUnit: 'bel' }), -0.6);
  closeTo(shockSlope({ ...section, targetLevel: 25.1188643150958, slopeUnit: 'db' }), -6);
});

test('sine converts displacement and acceleration as peak amplitudes', () => {
  assert.equal(G0, 9.80665);
  closeTo(sineAcceleration({ frequency: 20, displacement: 6.25 }), 10.064195623469136);
  closeTo(sineDisplacement({ frequency: 20, acceleration: 10 }), 6.210133659788323);
  assert.equal(sineAcceleration({ frequency: 20, displacement: 0 }), 0);
  assert.equal(sineDisplacement({ frequency: 20, acceleration: 0 }), 0);
});

test('random vibration uses the power decibel ratio on both spectrum edges', () => {
  const lower = { referenceFrequency: 50, targetFrequency: 20, referenceLevel: 0.1 };
  const upper = { referenceFrequency: 800, targetFrequency: 2000, referenceLevel: 0.25 };
  closeTo(psdLevel({ ...lower, slope: 6 }), 0.016100640129712487);
  closeTo(psdSlope({ ...lower, targetLevel: 0.016100640129712487 }), 6);
  closeTo(psdLevel({ ...upper, slope: -6 }), 0.040251600324281205);
  closeTo(psdSlope({ ...upper, targetLevel: 0.040251600324281205 }), -6);
  closeTo(psdLevel({
    referenceFrequency: 100, targetFrequency: 200, referenceLevel: 10, slope: 6,
  }), 39.81071705534973);
});

test('PSD converts both linear units using squared standard gravity', () => {
  closeTo(convertPsd(0.1, 'g2', 'si'), 9.61703842225);
  closeTo(convertPsd(24.042596055625, 'si', 'g2'), 0.25);
  assert.equal(convertPsd(0, 'si', 'g2'), 0);
  assert.equal(convertPsd(0.1, 'g2', 'g2'), 0.1);
});

test('PSD level returns the specified target unit with g²/Hz defaults', () => {
  const section = { referenceFrequency: 100, targetFrequency: 200, slope: 10 };
  closeTo(psdLevel({ ...section, referenceLevel: 0.1, targetUnit: 'si' }), 96.1703842225);
  closeTo(psdLevel({ ...section, referenceLevel: 9.61703842225, referenceUnit: 'si' }), 1);
  closeTo(psdLevel({
    ...section, referenceLevel: 9.61703842225, referenceUnit: 'si', targetUnit: 'si',
  }), 96.1703842225);
});

test('PSD level only converts units at equal frequencies', () => {
  const section = { referenceFrequency: 100, targetFrequency: 100, slope: -15, referenceLevel: 9.61703842225 };
  assert.equal(psdLevel({ ...section, referenceUnit: 'si', targetUnit: 'si' }), 9.61703842225);
  assert.equal(psdLevel({ ...section, referenceUnit: 'si' }), 0.1);
});

test('PSD level avoids overflow when changing units before or after slope', () => {
  const frequencies = { referenceFrequency: 100, targetFrequency: 200 };
  closeTo(psdLevel({
    ...frequencies, referenceLevel: 1e308, slope: -100, targetUnit: 'si',
  }), 9.61703842225e299);
  closeTo(psdLevel({
    ...frequencies, referenceLevel: 1e308, referenceUnit: 'si', slope: 20,
  }), 1.0398211550100475e308);
  closeTo(psdLevel({
    ...frequencies, referenceLevel: 1e-250, slope: 3510, targetUnit: 'si',
  }), 9.617038422250001e102);
});

test('PSD level retains a representable result when an intermediate level underflows', () => {
  const frequencies = { referenceFrequency: 100, targetFrequency: 200 };
  assert.equal(psdLevel({
    ...frequencies, referenceLevel: 1e-323, slope: -10, targetUnit: 'si',
  }), 9.4e-323);
  assert.equal(psdLevel({
    ...frequencies, referenceLevel: 1e-323, referenceUnit: 'si', slope: 100,
  }), 1.02747982e-315);
});

test('PSD slope normalizes either endpoint from SI with g²/Hz defaults', () => {
  const frequencies = { referenceFrequency: 100, targetFrequency: 200 };
  closeTo(psdSlope({
    ...frequencies, referenceLevel: 0.1, targetLevel: 19.2340768445, targetUnit: 'si',
  }), 3.010299956639812);
  closeTo(psdSlope({
    ...frequencies, referenceLevel: 19.2340768445, referenceUnit: 'si', targetLevel: 0.1,
  }), -3.010299956639812);
  closeTo(psdSlope({
    ...frequencies,
    referenceLevel: 9.61703842225,
    referenceUnit: 'si',
    targetLevel: 19.2340768445,
    targetUnit: 'si',
  }), 3.010299956639812);
});

test('equivalent normal PSD levels in mixed units give exactly zero slope', () => {
  const frequencies = { referenceFrequency: 100, targetFrequency: 200 };
  assert.equal(psdSlope({
    ...frequencies, referenceLevel: 0.25, targetLevel: 24.042596055625, targetUnit: 'si',
  }), 0);
  assert.equal(psdSlope({
    ...frequencies, referenceLevel: 24.042596055625, referenceUnit: 'si', targetLevel: 0.25,
  }), 0);
});

test('PSD slope remains finite when both common-unit conversions are out of range', () => {
  const frequencies = { referenceFrequency: 100, targetFrequency: 200 };
  closeTo(psdSlope({
    ...frequencies, referenceLevel: 1e308, referenceUnit: 'g2', targetLevel: 1e-322, targetUnit: 'si',
  }), -6319.882266986064);
  closeTo(psdSlope({
    ...frequencies, referenceLevel: 1e-322, referenceUnit: 'si', targetLevel: 1e308, targetUnit: 'g2',
  }), 6319.882266986064);
  closeTo(psdSlope({
    ...frequencies, referenceLevel: 1e307, referenceUnit: 'g2', targetLevel: 1e308, targetUnit: 'si',
  }), -9.830413511545375);
});

test('forward levels preserve the reference at the same frequency', () => {
  const section = { referenceFrequency: 100, targetFrequency: 100, referenceLevel: 300 };
  assert.equal(shockLevel({ ...section, slope: 8 }), 300);
  assert.equal(psdLevel({ ...section, slope: -6 }), 300);
  assert.equal(shockLevel({ ...section, targetFrequency: 400, slope: 0 }), 300);
  assert.equal(psdLevel({ ...section, targetFrequency: 400, slope: 0 }), 300);
});

test('reverse slopes require distinct frequencies', () => {
  const section = { referenceFrequency: 100, targetFrequency: 100, referenceLevel: 10, targetLevel: 10 };
  rangeError(() => shockSlope(section));
  rangeError(() => psdSlope(section));
  assert.equal(shockSlope({ ...section, targetFrequency: 50 }), 0);
  assert.equal(psdSlope({ ...section, targetFrequency: 50 }), 0);
});

test('checks invalid frequencies, levels, slopes and units', () => {
  const section = { referenceFrequency: 100, targetFrequency: 200, referenceLevel: 10 };
  rangeError(() => octaveSpan(0, 100));
  rangeError(() => octaveSpan(100, Infinity));
  rangeError(() => shockLevel({ ...section, referenceLevel: 0, slope: 6 }));
  rangeError(() => shockSlope({ ...section, targetLevel: -10 }));
  rangeError(() => shockLevel({ ...section, slope: NaN }));
  rangeError(() => shockLevel({ ...section, slope: 6, slopeUnit: 'dB' }));
  rangeError(() => psdLevel({ ...section, referenceLevel: -0.1, slope: 6 }));
  rangeError(() => psdLevel({ ...section, slope: 6, targetUnit: 'g²/Hz' }));
  rangeError(() => psdLevel({ ...section, slope: 6, referenceUnit: null }));
  rangeError(() => psdSlope({ ...section, targetLevel: 0 }));
  rangeError(() => psdSlope({ ...section, targetLevel: 1, targetUnit: 'g²/Hz' }));
  rangeError(() => psdSlope({ ...section, targetLevel: 1, referenceUnit: null }));
  rangeError(() => sineAcceleration({ frequency: 0, displacement: 0 }));
  rangeError(() => sineAcceleration({ frequency: 20, displacement: -1 }));
  rangeError(() => sineDisplacement({ frequency: 20, acceleration: NaN }));
  rangeError(() => convertPsd(-1, 'g2', 'si'));
  rangeError(() => convertPsd(1, 'si', 'invalid'));
});

test('returns representable results when an intermediate ratio is out of range', () => {
  const section = { referenceFrequency: 100, targetFrequency: 200, referenceLevel: 1e-250 };
  closeTo(shockLevel({ ...section, slope: 8000 }), 1e150);
  closeTo(psdSlope({ ...section, targetLevel: 1e150 }), 4000);
  closeTo(psdLevel({ ...section, referenceLevel: 1e250, slope: -4000 }), 1e-150);
  closeTo(sineAcceleration({ frequency: 1e155, displacement: 1e-40 }), 4.025678249387653e267);
});

test('reports overflow and underflow for nonzero inputs', () => {
  const section = { referenceFrequency: 100, targetFrequency: 200, referenceLevel: 1 };
  rangeError(() => shockLevel({ ...section, slope: 8000 }));
  rangeError(() => psdLevel({ ...section, slope: -4000 }));
  rangeError(() => psdLevel({ ...section, referenceLevel: 1e308, slope: 0, targetUnit: 'si' }));
  rangeError(() => psdLevel({ ...section, referenceLevel: 1e-323, slope: 0, referenceUnit: 'si' }));
  rangeError(() => sineAcceleration({ frequency: 1e300, displacement: 1 }));
  rangeError(() => sineDisplacement({ frequency: 1e300, acceleration: 1 }));
  rangeError(() => convertPsd(Number.MAX_VALUE, 'g2', 'si'));
  rangeError(() => convertPsd(Number.MIN_VALUE, 'si', 'g2'));
});

test('integrates flat PSD to bandwidth times level in its supplied units', () => {
  const segment = { startFrequency: 20, endFrequency: 120, startLevel: 0.25, slope: 0 };
  const result = integratePsd([segment]);
  assert.deepEqual(result.segments, [{ ...segment, row: 0, endLevel: 0.25, area: 25 }]);
  assert.equal(result.rmsG, 5);
  closeTo(result.rmsSi, 49.03325);

  const si = integratePsd([{ ...segment, startLevel: 24.042596055625 }], 'si');
  closeTo(si.segments[0].area, 2404.2596055625);
  closeTo(si.rmsG, 5);
  closeTo(si.rmsSi, 49.03325);
});

test('integrates a specified pair of levels as a line on a log-log spectrum', () => {
  const profile = [{ startFrequency: 20, endFrequency: 80, startLevel: 2, endLevel: 32 }];
  const { rmsG, segments: [segment] } = integratePsd(profile);
  assert.equal(segment.endLevel, 32);
  closeTo(segment.slope, 6.020599913279624);
  closeTo(segment.area, 840);
  closeTo(rmsG, 28.982753492378876);
});

test('integrates the logarithmic limit for inverse-frequency PSD', () => {
  const profile = [{ startFrequency: 10, endFrequency: 1000, startLevel: 2, endLevel: 0.02 }];
  const { segments: [segment] } = integratePsd(profile);
  closeTo(segment.slope, -3.010299956639812);
  closeTo(segment.area, 92.10340371976183);
  const nearLimit = integratePsd([{
    startFrequency: 10, endFrequency: 1000, startLevel: 2, slope: -3.010299956640113,
  }]);
  closeTo(nearLimit.segments[0].area, 92.10340371974062);
});

test('integrates the three documented bands at the literal signed slopes', () => {
  const profile = [
    { startFrequency: 20, endFrequency: 50, endLevel: 0.1, slope: 6 },
    { startFrequency: 50, endFrequency: 800, startLevel: 0.1, endLevel: 0.1 },
    { startFrequency: 800, endFrequency: 2000, startLevel: 0.1, slope: -6 },
  ];
  const { rmsG, rmsSi, segments } = integratePsd(profile);
  assert.equal(segments[0].slope, 6);
  assert.equal(segments[2].slope, -6);
  closeTo(segments[0].startLevel, 0.016100640129712487);
  closeTo(segments[2].endLevel, 0.016100640129712487);
  closeTo(segments[0].area, 1.5628941017812401);
  assert.equal(segments[1].area, 75);
  closeTo(segments[2].area, 48.128066988543836);
  closeTo(rmsG, 11.166510694497412);
  closeTo(rmsSi, 109.50606210219303);
});

test('sorts without mutating input and allows gaps or discontinuous shared boundaries', () => {
  const high = Object.freeze({ startFrequency: 40, endFrequency: 45, endLevel: 3, slope: 0 });
  const middle = Object.freeze({ startFrequency: 11, endFrequency: 15, startLevel: 2, slope: 0 });
  const low = Object.freeze({ startFrequency: 10, endFrequency: 11, startLevel: 1, endLevel: 1 });
  const profile = Object.freeze([high, middle, low]);
  const { rmsG, segments } = integratePsd(profile);
  assert.deepEqual(segments.map(({ row, area }) => [row, area]), [[2, 1], [1, 8], [0, 15]]);
  assert.equal(segments[0].endLevel, 1);
  assert.equal(segments[1].startLevel, 2);
  closeTo(rmsG, 4.898979485566356);
});

test('rejects overlapping intervals and identifies both original rows', () => {
  const profile = [
    { startFrequency: 20, endFrequency: 40, startLevel: 1, slope: 0 },
    { startFrequency: 50, endFrequency: 60, startLevel: 1, endLevel: 2 },
    { startFrequency: 10, endFrequency: 21, endLevel: 1, slope: 0 },
  ];
  assert.throws(() => integratePsd(profile), {
    name: 'RangeError', message: /(?:第 1 行.*第 3 行|第 3 行.*第 1 行).*重叠/, row: 0, field: 'startFrequency',
  });
});

test('validates PSD integration input and identifies the invalid row', () => {
  const valid = { startFrequency: 20, endFrequency: 40, startLevel: 1, slope: 0 };
  rangeError(() => integratePsd([]));
  rangeError(() => integratePsd(null));
  rangeError(() => integratePsd([valid], 'Hz'));
  const invalidRows = [
    null,
    { ...valid, startFrequency: 0 },
    { ...valid, endFrequency: 20 },
    { ...valid, endFrequency: 10 },
    { ...valid, endFrequency: Infinity },
    { ...valid, startLevel: 0 },
    { ...valid, startLevel: -1 },
    { ...valid, slope: Infinity },
    { ...valid, slope: undefined },
    { ...valid, startLevel: undefined },
    { ...valid, endLevel: 1 },
    { ...valid, slope: -4000 },
  ];
  for (const row of invalidRows) {
    assert.throws(() => integratePsd([valid, row]), { name: 'RangeError', message: /第 2 行/, row: 1 });
  }
  assert.throws(() => integratePsd([{ ...valid, startFrequency: 0 }]), { row: 0, field: 'startFrequency' });
  assert.throws(() => integratePsd([{ ...valid, endFrequency: 10 }]), { row: 0, field: 'endFrequency' });
});

test('computes finite RMS when the sum of individually representable areas overflows', () => {
  const profile = [
    { startFrequency: 1, endFrequency: 2, startLevel: 1e308, slope: 0 },
    { startFrequency: 2, endFrequency: 3, endLevel: 1e308, slope: 0 },
  ];
  const { rmsG, segments } = integratePsd(profile);
  assert.deepEqual(segments.map(({ area }) => area), [1e308, 1e308]);
  closeTo(rmsG, 1.414213562373095e154);
});

test('infers the adjacent PSD of the documented bands regardless of insertion order', () => {
  const bands = Object.freeze([
    Object.freeze({ startFrequency: 800, endFrequency: 2000, value: -6, unit: 'db' }),
    Object.freeze({ startFrequency: 20, endFrequency: 50, value: 6, unit: 'db' }),
    Object.freeze({ startFrequency: 50, endFrequency: 800, value: 0.1, unit: 'g2' }),
  ]);
  const { rmsG, rmsSi, segments } = integratePsdBands(bands);
  assert.deepEqual(segments.map(({ row, slope }) => [row, slope]), [[1, 6], [2, 0], [0, -6]]);
  closeTo(segments[0].startLevel, 0.016100640129712487);
  closeTo(segments[2].endLevel, 0.016100640129712487);
  assert.equal(segments[0].endLevel, 0.1);
  assert.equal(segments[2].startLevel, 0.1);
  assert.equal(segments[1].area, 75);
  closeTo(rmsG, 11.166510694497412);
  closeTo(rmsSi, 109.50606210219303);
});

test('extends adjacent slope chains both forwards and backwards from a known band', () => {
  const bands = [
    { startFrequency: 6.25, endFrequency: 12.5, value: -10, unit: 'db' },
    { startFrequency: 100, endFrequency: 200, value: -10, unit: 'db' },
    { startFrequency: 12.5, endFrequency: 25, value: 10, unit: 'db' },
    { startFrequency: 25, endFrequency: 50, value: 0.2, unit: 'g2' },
    { startFrequency: 50, endFrequency: 100, value: 10, unit: 'db' },
  ];
  const { segments } = integratePsdBands(bands);
  assert.deepEqual(segments.map(({ row }) => row), [0, 2, 3, 4, 1]);
  closeTo(segments[0].startLevel, 0.2);
  closeTo(segments[0].endLevel, 0.02);
  closeTo(segments[1].endLevel, 0.2);
  closeTo(segments[3].startLevel, 0.2);
  closeTo(segments[3].endLevel, 2);
  closeTo(segments[4].endLevel, 0.2);
});

test('allows independently anchored bands across gaps and never infers across a gap', () => {
  const plateau = { startFrequency: 101, endFrequency: 200, value: 2, unit: 'g2' };
  const slope = { startFrequency: 50, endFrequency: 100, value: 0, unit: 'db' };
  assert.throws(() => integratePsdBands([plateau, slope]), {
    name: 'RangeError', code: 'MISSING_PSD_REFERENCE', message: /第 2 行.*相邻.*锚点/, row: 1, field: 'value',
  });
  const { rmsG, segments } = integratePsdBands([plateau, { ...slope, anchorSide: 'start', anchorLevel: 1 }]);
  assert.deepEqual(segments.map(({ area }) => area), [50, 198]);
  closeTo(rmsG, 15.748015748023622);
});

test('explicitly anchored slope does not require a neighboring band', () => {
  const { segments: [segment] } = integratePsdBands([{
    startFrequency: 100, endFrequency: 200, value: 10, unit: 'db', anchorSide: 'end', anchorLevel: 10,
  }]);
  closeTo(segment.startLevel, 1);
  assert.equal(segment.endLevel, 10);
  assert.equal(segment.slope, 10);
});

test('converts SI flat density before combining with g²/Hz bands', () => {
  const bands = [
    { startFrequency: 20, endFrequency: 120, value: 24.042596055625, unit: 'si' },
    { startFrequency: 120, endFrequency: 220, value: 0, unit: 'db' },
  ];
  const { rmsG, rmsSi, segments } = integratePsdBands(bands);
  closeTo(segments[0].area, 25);
  closeTo(segments[1].area, 25);
  closeTo(segments[1].startLevel, 0.25);
  closeTo(segments[1].endLevel, 0.25);
  closeTo(rmsG, 7.0710678118654755);
  closeTo(rmsSi, 69.34348715723056);
});

test('uses the lower reference when both boundaries are anchored and preserves a jump', () => {
  const bands = [
    { startFrequency: 40, endFrequency: 80, value: 0.25, unit: 'g2' },
    { startFrequency: 10, endFrequency: 20, value: 10, unit: 'db', anchorSide: 'end', anchorLevel: 0.1 },
    { startFrequency: 20, endFrequency: 40, value: 10, unit: 'db' },
  ];
  const { segments } = integratePsdBands(bands);
  assert.equal(segments[1].startLevel, 0.1);
  closeTo(segments[1].endLevel, 1);
  assert.equal(segments[2].startLevel, 0.25);
});

test('band errors use the original input row and discriminator fields', () => {
  const flat = { startFrequency: 100, endFrequency: 200, value: 2, unit: 'g2' };
  const overlap = { startFrequency: 80, endFrequency: 101, value: 0, unit: 'db' };
  assert.throws(() => integratePsdBands([flat, overlap]), {
    name: 'RangeError', message: /第 1 行.*第 2 行.*重叠/, row: 0, field: 'startFrequency',
  });
  rangeError(() => integratePsdBands([]));
  for (const [band, field] of [
    [{ ...flat, startFrequency: -1 }, 'startFrequency'],
    [{ ...flat, endFrequency: 100 }, 'endFrequency'],
    [{ ...flat, value: 0 }, 'value'],
    [{ ...flat, value: -1, unit: 'si' }, 'value'],
    [{ ...flat, value: Infinity, unit: 'db' }, 'value'],
    [{ ...flat, unit: 'Hz' }, 'unit'],
    [{ ...flat, unit: 'db', anchorLevel: 1 }, 'anchorSide'],
    [{ ...flat, unit: 'db', anchorSide: 'end', anchorLevel: 0 }, 'anchorLevel'],
  ]) {
    assert.throws(() => integratePsdBands([flat, band]), {
      name: 'RangeError', message: /第 2 行/, row: 1, field,
    });
  }
});
