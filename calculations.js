(function () {
  'use strict';

  const G0 = 9.80665;
  const PSD_SCALE = G0 ** 2;
  const SINE_SCALE = (2 * Math.PI) ** 2 / (1000 * G0);
  const MIN_NORMAL = 2 ** -1022;

  function requirePositive(value, name) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`${name}必须是大于 0 的有限数值。`);
    }
  }

  function requireNonnegative(value, name) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name}必须是大于或等于 0 的有限数值。`);
    }
  }

  function positiveResult(value) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError('计算结果超出可表示的数值范围。');
    }
    return value;
  }

  function logRatio(reference, target) {
    const lower = Math.min(reference, target);
    const upper = Math.max(reference, target);
    const relativeIncrease = (upper - lower) / lower;
    // log1p preserves the difference between nearly identical values.
    const magnitude = Number.isFinite(relativeIncrease)
      ? Math.log1p(relativeIncrease)
      : Math.log(upper) - Math.log(lower);
    return target < reference ? -magnitude : magnitude;
  }

  function octaveSpan(referenceFrequency, targetFrequency) {
    requirePositive(referenceFrequency, '参考频率');
    requirePositive(targetFrequency, '目标频率');
    return logRatio(referenceFrequency, targetFrequency) / Math.LN2;
  }

  function spectrumLevel(
    { referenceFrequency, targetFrequency, referenceLevel, slope },
    coefficient,
    referenceScale = 1,
    targetScale = 1,
  ) {
    const octaves = octaveSpan(referenceFrequency, targetFrequency);
    requirePositive(referenceLevel, '参考量级');
    if (!Number.isFinite(slope)) {
      throw new RangeError('斜率必须是有限数值。');
    }

    const exponent = (slope / coefficient) * octaves;
    const factor = 10 ** exponent;
    const changesUnit = referenceScale !== targetScale;
    if (Number.isFinite(factor) && factor >= MIN_NORMAL) {
      const level = referenceLevel * factor;
      if (!changesUnit) {
        return positiveResult(level);
      }
      if (Number.isFinite(level) && (level >= MIN_NORMAL || factor === 1)) {
        return positiveResult(level * referenceScale / targetScale);
      }
    }

    // Include both the slope and the unit change before rounding the final level.
    const logScale = Math.log(referenceScale) - Math.log(targetScale);
    return positiveResult(Math.exp(Math.log(referenceLevel) + exponent * Math.LN10 + logScale));
  }

  function spectrumSlope(
    { referenceFrequency, targetFrequency, referenceLevel, targetLevel },
    coefficient,
    levelLogRatio = logRatio,
  ) {
    const octaves = octaveSpan(referenceFrequency, targetFrequency);
    requirePositive(referenceLevel, '参考量级');
    requirePositive(targetLevel, '目标量级');
    if (octaves === 0) {
      throw new RangeError('反算斜率时，参考频率和目标频率必须不同。');
    }
    const logChange = levelLogRatio(referenceLevel, targetLevel);
    return logChange === 0 ? 0 : coefficient * logChange / Math.LN10 / octaves;
  }

  function shockCoefficient(slopeUnit = 'db') {
    // Amplitude ratios use 20 log10 for decibels and 2 log10 for bels.
    if (slopeUnit === 'db') {
      return 20;
    }
    if (slopeUnit === 'bel') {
      return 2;
    }
    throw new RangeError('冲击斜率单位必须是 dB/oct 或 B/oct。');
  }

  function shockLevel(values) {
    return spectrumLevel(values, shockCoefficient(values.slopeUnit));
  }

  function shockSlope(values) {
    return spectrumSlope(values, shockCoefficient(values.slopeUnit));
  }

  function sineAmount(frequency, amount, name, toAcceleration) {
    requirePositive(frequency, '频率');
    requireNonnegative(amount, name);
    if (amount === 0) {
      return 0;
    }

    const scale = SINE_SCALE * frequency ** 2;
    if (Number.isFinite(scale) && scale >= MIN_NORMAL) {
      return positiveResult(toAcceleration ? amount * scale : amount / scale);
    }

    const logScale = Math.log(SINE_SCALE) + 2 * Math.log(frequency);
    const logAmount = Math.log(amount);
    return positiveResult(Math.exp(toAcceleration ? logAmount + logScale : logAmount - logScale));
  }

  function sineAcceleration({ frequency, displacement }) {
    return sineAmount(frequency, displacement, '位移峰值', true);
  }

  function sineDisplacement({ frequency, acceleration }) {
    return sineAmount(frequency, acceleration, '加速度峰值', false);
  }

  function sineCrossover(displacementMm, accelerationG) {
    requireNonnegative(displacementMm, '位移峰值');
    requireNonnegative(accelerationG, '加速度峰值');
    if (displacementMm === 0 || accelerationG === 0) return null;
    const frequency = Math.sqrt(accelerationG) / (Math.sqrt(SINE_SCALE) * Math.sqrt(displacementMm));
    return positiveResult(frequency);
  }

  function psdLevel({ referenceUnit = 'g2', targetUnit = 'g2', ...values }) {
    return spectrumLevel(values, 10, psdUnitScale(referenceUnit), psdUnitScale(targetUnit));
  }

  function psdUnitScale(unit) {
    if (unit === 'g2') {
      return PSD_SCALE;
    }
    if (unit === 'si') {
      return 1;
    }
    throw new RangeError('加速度功率谱密度的单位必须是 g²/Hz 或 (m/s²)²/Hz。');
  }

  function mixedPsdLogRatio(g2Level, siLevel) {
    let g2Endpoint = g2Level * PSD_SCALE;
    let siEndpoint = siLevel;
    if (!Number.isFinite(g2Endpoint) || g2Endpoint < MIN_NORMAL) {
      g2Endpoint = g2Level;
      siEndpoint = siLevel / PSD_SCALE;
      if (siEndpoint < MIN_NORMAL) {
        // Apply the conversion in log space when neither linear conversion is reliable.
        return logRatio(g2Level, siLevel) - Math.log(PSD_SCALE);
      }
    }

    // Equivalent normal inputs can differ by a rounding step after unit conversion.
    if (Math.min(g2Endpoint, siEndpoint) >= MIN_NORMAL &&
        Math.abs(siEndpoint - g2Endpoint) <= Math.max(g2Endpoint, siEndpoint) * Number.EPSILON) {
      return 0;
    }
    return logRatio(g2Endpoint, siEndpoint);
  }

  function psdSlope({ referenceUnit = 'g2', targetUnit = 'g2', ...values }) {
    if (psdUnitScale(referenceUnit) === psdUnitScale(targetUnit)) {
      return spectrumSlope(values, 10);
    }
    const levelLogRatio = referenceUnit === 'g2'
      ? mixedPsdLogRatio
      : (referenceLevel, targetLevel) => -mixedPsdLogRatio(targetLevel, referenceLevel);
    return spectrumSlope(values, 10, levelLogRatio);
  }

  function convertPsd(value, fromUnit, toUnit) {
    const fromScale = psdUnitScale(fromUnit);
    const toScale = psdUnitScale(toUnit);
    requireNonnegative(value, '加速度功率谱密度');
    if (value === 0) {
      return 0;
    }
    if (fromScale === toScale) {
      return value;
    }
    return positiveResult(value * fromScale / toScale);
  }

  function segmentError(row, message, field) {
    return Object.assign(new RangeError(`第 ${row + 1} 行${message}`), { row, field });
  }

  function requirePositiveSegmentInput(value, label, row, field) {
    if (!Number.isFinite(value) || value <= 0) {
      throw segmentError(row, `${label}必须是大于 0 的有限数值。`, field);
    }
  }

  function requireBandRange(segment, row, label = ' PSD 频段') {
    if (!segment || typeof segment !== 'object' || Array.isArray(segment)) {
      throw segmentError(row, `必须是有效的${label}。`);
    }
    const { startFrequency, endFrequency } = segment;
    requirePositiveSegmentInput(startFrequency, '起始频率', row, 'startFrequency');
    requirePositiveSegmentInput(endFrequency, '结束频率', row, 'endFrequency');
    if (endFrequency <= startFrequency) {
      throw segmentError(row, '结束频率必须大于起始频率。', 'endFrequency');
    }
  }

  function powerLawArea(anchorFrequency, anchorLevel, logFrequencySpan, logProductChange) {
    // With t = ln(f), P(f) df = f·P(f) dt. Integrate the exponential
    // from its larger endpoint so the exponential argument stays nonpositive.
    const distance = Math.abs(logProductChange);
    const weight = distance === 0
      ? logFrequencySpan
      : logFrequencySpan * (-Math.expm1(-distance) / distance);
    const logMaxProduct = Math.log(anchorFrequency) + Math.log(anchorLevel) + Math.max(0, logProductChange);
    return Math.exp(logMaxProduct + Math.log(weight));
  }

  function normalizePsdSegment(segment, row, slopeField = 'slope') {
    requireBandRange(segment, row);
    let field;
    try {
      const { startFrequency, endFrequency } = segment;
      let { startLevel, endLevel, slope } = segment;
      const hasStart = startLevel !== undefined;
      const hasEnd = endLevel !== undefined;
      if (Number(hasStart) + Number(hasEnd) + Number(slope !== undefined) !== 2) {
        throw new RangeError('需填写两个端点的 PSD，或填写一个端点的 PSD 和斜率。');
      }
      if (hasStart) {
        field = 'startLevel';
        requirePositive(startLevel, '起始 PSD');
      }
      if (hasEnd) {
        field = 'endLevel';
        requirePositive(endLevel, '结束 PSD');
      }

      const anchorFrequency = hasStart ? startFrequency : endFrequency;
      const anchorLevel = hasStart ? startLevel : endLevel;
      const logFrequencySpan = logRatio(startFrequency, endFrequency);
      const octaves = logFrequencySpan / Math.LN2;
      let logLevelChange;
      if (hasStart && hasEnd) {
        logLevelChange = logRatio(startLevel, endLevel);
        slope = 10 * logLevelChange / Math.LN10 / octaves;
      } else {
        field = slopeField;
        const otherLevel = psdLevel({
          referenceFrequency: anchorFrequency,
          targetFrequency: hasStart ? endFrequency : startFrequency,
          referenceLevel: anchorLevel,
          slope,
        });
        if (hasStart) {
          endLevel = otherLevel;
        } else {
          startLevel = otherLevel;
        }
        logLevelChange = (slope / 10) * octaves * Math.LN10;
      }

      field = undefined;
      const logProductChange = logFrequencySpan + logLevelChange;
      const area = logLevelChange === 0
        ? anchorLevel * (endFrequency - startFrequency)
        : powerLawArea(anchorFrequency, anchorLevel, logFrequencySpan, hasStart ? logProductChange : -logProductChange);
      return { row, startFrequency, endFrequency, startLevel, endLevel, slope, area: positiveResult(area) };
    } catch (error) {
      if (error instanceof RangeError) {
        throw segmentError(row, error.message, field);
      }
      throw error;
    }
  }

  function sortSpectrumBands(segments, normalize, label = ' PSD 频段') {
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new RangeError(`请至少填写一个${label}。`);
    }

    const sorted = Array.from(segments, normalize);
    sorted.sort((first, second) => first.startFrequency - second.startFrequency);
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const current = sorted[index];
      if (current.startFrequency < previous.endFrequency) {
        throw segmentError(current.row, `频率区间与第 ${previous.row + 1} 行重叠。`, 'startFrequency');
      }
    }
    return sorted;
  }

  function psdIntegrationResult(segments, unit) {
    let rms = 0;
    for (const segment of segments) {
      // Combining square roots avoids overflowing the sum of large areas.
      rms = Math.hypot(rms, Math.sqrt(segment.area));
    }

    return {
      rmsG: unit === 'g2' ? rms : rms / G0,
      rmsSi: unit === 'si' ? rms : rms * G0,
      segments,
    };
  }

  function integratePsd(segments, unit = 'g2') {
    psdUnitScale(unit);
    return psdIntegrationResult(sortSpectrumBands(segments, normalizePsdSegment), unit);
  }

  function anchorPsdBand(band, side, level) {
    return normalizePsdSegment({ ...band, [`${side}Level`]: level }, band.row, 'value');
  }

  function preparePsdBand(band, row) {
    requireBandRange(band, row);
    const { startFrequency, endFrequency, value, unit, anchorSide, anchorLevel } = band;
    if (unit !== 'db') {
      if (unit !== 'g2' && unit !== 'si') {
        throw segmentError(row, '单位必须是 g²/Hz、(m/s²)²/Hz 或 dB/oct。', 'unit');
      }
      requirePositiveSegmentInput(value, 'PSD', row, 'value');
      let level;
      try {
        level = convertPsd(value, unit, 'g2');
      } catch (error) {
        throw segmentError(row, error.message, 'value');
      }
      return normalizePsdSegment({ startFrequency, endFrequency, startLevel: level, endLevel: level }, row);
    }

    if (!Number.isFinite(value)) {
      throw segmentError(row, '斜率必须是有限数值。', 'value');
    }
    const segment = { row, startFrequency, endFrequency, slope: value };
    if (anchorSide === undefined && anchorLevel === undefined) {
      return segment;
    }
    if (anchorSide !== 'start' && anchorSide !== 'end') {
      throw segmentError(row, '请选择起始端或结束端作为锚点。', 'anchorSide');
    }
    requirePositiveSegmentInput(anchorLevel, '锚点 PSD', row, 'anchorLevel');
    return anchorPsdBand(segment, anchorSide, anchorLevel);
  }

  function resolveAdjacentBands(segments, anchorBand) {
    // Propagate from lower-frequency neighbors first, then fill the bands
    // whose only reference is at a higher frequency.
    for (let index = 1; index < segments.length; index += 1) {
      const current = segments[index];
      const previous = segments[index - 1];
      if (current.startLevel === undefined && previous.endLevel !== undefined &&
          current.startFrequency === previous.endFrequency) {
        segments[index] = anchorBand(current, 'start', previous.endLevel);
      }
    }
    for (let index = segments.length - 2; index >= 0; index -= 1) {
      const current = segments[index];
      const next = segments[index + 1];
      if (current.endLevel === undefined && next.startLevel !== undefined &&
          current.endFrequency === next.startFrequency) {
        segments[index] = anchorBand(current, 'end', next.startLevel);
      }
    }

    return segments.find(segment => segment.startLevel === undefined);
  }

  function integratePsdBands(bands) {
    const segments = sortSpectrumBands(bands, preparePsdBand);
    const unanchored = resolveAdjacentBands(segments, anchorPsdBand);
    if (unanchored) {
      const error = segmentError(unanchored.row, '斜率频段需要相邻频段的参考 PSD，请添加相邻频段或设置锚点。', 'value');
      error.code = 'MISSING_PSD_REFERENCE';
      throw error;
    }
    return psdIntegrationResult(segments, 'g2');
  }

  function prepareSineBand(band, row) {
    requireBandRange(band, row, '正弦频段');
    const { startFrequency, endFrequency, value, unit } = band;
    if (unit !== 'g' && unit !== 'mm') {
      throw segmentError(row, '正弦幅值的单位必须是 mm 或 g。', 'unit');
    }

    const segment = { row, startFrequency, endFrequency };
    try {
      if (unit === 'g') {
        return {
          ...segment, startG: value, endG: value,
          startMm: sineDisplacement({ frequency: startFrequency, acceleration: value }),
          endMm: sineDisplacement({ frequency: endFrequency, acceleration: value }),
        };
      }
      return {
        ...segment,
        startG: sineAcceleration({ frequency: startFrequency, displacement: value }),
        endG: sineAcceleration({ frequency: endFrequency, displacement: value }),
        startMm: value, endMm: value,
      };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw segmentError(row, error.message, 'value');
    }
  }

  function buildSineBands(bands) {
    return { segments: sortSpectrumBands(bands, prepareSineBand, '正弦频段') };
  }

  function prepareShockBand(band, row) {
    requireBandRange(band, row, '冲击频段');
    const { startFrequency, endFrequency, value, endValue, unit } = band;
    const segment = { row, startFrequency, endFrequency };
    if (unit === 'g' || unit === 'gEndpoints') {
      requirePositiveSegmentInput(value, '冲击量级', row, 'value');
      const endLevel = unit === 'g' ? value : endValue;
      requirePositiveSegmentInput(endLevel, '结束冲击量级', row, 'endValue');
      const slopeDb = shockSlope({
        referenceFrequency: startFrequency, targetFrequency: endFrequency,
        referenceLevel: value, targetLevel: endLevel,
      });
      return { ...segment, startLevel: value, endLevel, slopeDb };
    }

    if (unit !== 'db' && unit !== 'bel') {
      throw segmentError(row, '冲击频段的单位必须是 g、dB/oct 或 B/oct。', 'unit');
    }
    if (!Number.isFinite(value)) {
      throw segmentError(row, '斜率必须是有限数值。', 'value');
    }
    const slopeDb = unit === 'bel' ? value * 10 : value;
    if (!Number.isFinite(slopeDb)) {
      throw segmentError(row, '换算后的 dB/oct 斜率超出可表示的数值范围。', 'value');
    }
    return { ...segment, slopeDb };
  }

  function anchorShockBand(band, side, referenceLevel) {
    const { row, startFrequency, endFrequency, slopeDb } = band;
    const atStart = side === 'start';
    let targetLevel;
    try {
      targetLevel = shockLevel({
        referenceFrequency: atStart ? startFrequency : endFrequency,
        targetFrequency: atStart ? endFrequency : startFrequency,
        referenceLevel,
        slope: slopeDb,
      });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw segmentError(row, error.message, 'value');
    }
    return {
      ...band,
      startLevel: atStart ? referenceLevel : targetLevel,
      endLevel: atStart ? targetLevel : referenceLevel,
    };
  }

  function buildShockBands(bands) {
    const segments = sortSpectrumBands(bands, prepareShockBand, '冲击频段');
    const unanchored = resolveAdjacentBands(segments, anchorShockBand);
    if (unanchored) {
      const error = segmentError(unanchored.row, '斜率频段需要相接频段的参考冲击量级，请录入相接的 g 频段。', 'value');
      error.code = 'MISSING_SHOCK_REFERENCE';
      throw error;
    }
    return { segments: segments.map(({ startLevel: startG, endLevel: endG, ...segment }) => ({ ...segment, startG, endG })) };
  }

  const conversions = {
    G0,
    shockLevel,
    shockSlope,
    sineAcceleration,
    sineDisplacement,
    sineCrossover,
    psdLevel,
    psdSlope,
    convertPsd,
    integratePsd,
    integratePsdBands,
    buildSineBands,
    buildShockBands,
    octaveSpan,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = conversions;
  } else {
    globalThis.VibrationConversions = conversions;
  }
})();
