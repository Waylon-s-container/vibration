(() => {
  'use strict';

  const background = '#102d35';
  const foreground = '#dcebed';
  const muted = '#afc5ca';
  const font = 'Inter, "Microsoft YaHei", sans-serif';
  const mono = '"IBM Plex Mono", Consolas, "Microsoft YaHei", monospace';
  const clamp = (value, lower, upper) => Math.max(lower, Math.min(upper, value));
  function number(value, precision = 7) {
    const rounded = Number(value.toPrecision(precision));
    return String(Number.isFinite(rounded) ? rounded : value);
  }
  let chartId = 0;

  function interpolateLevel({ startLevel, endLevel }, fraction) {
    if (startLevel === endLevel || fraction <= 0) return startLevel;
    if (fraction >= 1) return endLevel;
    const result = Math.exp((1 - fraction) * Math.log(startLevel) + fraction * Math.log(endLevel));
    return clamp(result, Math.min(startLevel, endLevel), Math.max(startLevel, endLevel));
  }

  function logDistance(lower, upper) {
    const change = (upper - lower) / lower;
    return Number.isFinite(change) ? Math.log1p(change) : Math.log(upper) - Math.log(lower);
  }

  function levelsAt(segments, frequency) {
    const levels = [];
    for (const segment of segments) {
      const { startFrequency, endFrequency } = segment;
      if (frequency < startFrequency) break;
      if (frequency > endFrequency) continue;
      const position = logDistance(startFrequency, frequency) / logDistance(startFrequency, endFrequency);
      const level = interpolateLevel(segment, position);
      if (level !== levels.at(-1)) levels.push(level);
    }
    return levels;
  }

  function element(parent, tag, attributes = {}, text) {
    const child = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) child.setAttribute(name, value);
    if (text !== undefined) child.textContent = String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
    parent?.append(child);
    return child;
  }

  function line(parent, x1, y1, x2, y2, stroke, width = 1, dash = []) {
    const path = element(parent, 'line', { x1, y1, x2, y2, stroke, 'stroke-width': width });
    if (dash.length) path.setAttribute('stroke-dasharray', dash.join(' '));
    return path;
  }

  function label(parent, text, x, y, attributes) {
    return element(parent, 'text', { x, y, 'dominant-baseline': 'central', ...attributes }, text);
  }

  function measure(size, family = mono) {
    const context = document.createElement('canvas').getContext('2d');
    context.font = `${size}px ${family}`;
    return (text) => context.measureText(text).width;
  }

  function domains({ series, kind }) {
    const endpoints = new Set();
    let lowest = Infinity;
    let highest = 0;
    for (const { segments } of series) {
      for (const { startFrequency, endFrequency, startLevel, endLevel } of segments) {
        endpoints.add(startFrequency);
        endpoints.add(endFrequency);
        lowest = Math.min(lowest, startLevel, endLevel);
        highest = Math.max(highest, startLevel, endLevel);
      }
    }
    const frequencies = [...endpoints].sort((first, second) => first - second);
    const start = Math.log10(frequencies[0]);
    const end = Math.log10(frequencies.at(-1));
    const fullFrequencyDecades = kind === 'psdProfile' && end - start >= 1;
    const padding = Math.max(fullFrequencyDecades ? 0.5 : 1e-9, (end - start) * 0.075);
    const linear = lowest === 0;
    const low = linear ? 0 : Math.log10(lowest);
    const high = linear ? 1 : Math.log10(highest);
    const levelPad = linear ? 0 : Math.max(0.2, (high - low) * 0.15);
    const fullLevelDecades = kind === 'psdProfile' && high - low + 2 * levelPad >= 1;
    return {
      frequencies, linear, highest: highest || 1,
      min: fullFrequencyDecades ? Math.floor(start - padding) : start - padding,
      max: fullFrequencyDecades ? Math.ceil(end + padding) : end + padding,
      low: fullLevelDecades ? Math.floor(low) : low - levelPad,
      high: fullLevelDecades ? Math.ceil(high) : high + levelPad,
    };
  }

  function intersectsView(segments, { min, max }) {
    return segments.some(({ startFrequency, endFrequency }) =>
      Math.log10(startFrequency) <= max && Math.log10(endFrequency) >= min);
  }

  function logLabel(power, precision) {
    if (power >= -4 && power < 7) return number(10 ** power, precision);
    const exponent = Math.floor(power);
    const mantissa = number(10 ** (power - exponent), precision);
    return mantissa === '10' ? `1e${exponent + 1}` : `${mantissa}e${exponent}`;
  }

  function viewRange({ min, max }) {
    const precision = clamp(3 - Math.floor(Math.log10(max - min)), 6, 15);
    return `${logLabel(min, precision)}–${logLabel(max, precision)} Hz`;
  }

  function logTicks(min, max, length, preferDecades) {
    const span = max - min;
    const ticks = [];
    if (!(span > 0 && length > 0)) return ticks;
    if (span < 0.35) {
      const exponent = Math.floor(min);
      const start = 10 ** (min - exponent);
      const end = 10 ** (max - exponent);
      const target = (end - start) / clamp(Math.floor(length / 55), 3, 12);
      const scale = 10 ** Math.floor(Math.log10(target));
      const step = [1, 2, 5, 10].find((multiple) => multiple * scale >= target) * scale;
      const precision = clamp(3 - Math.floor(Math.log10(span)), 5, 15);
      const first = Math.ceil(start / step);
      for (let offset = 0; offset <= 12 && (first + offset) * step <= end; offset += 1) {
        const power = exponent + Math.log10((first + offset) * step);
        const position = (power - min) / span;
        ticks.push({ position, text: logLabel(power, precision), priority: 0 });
      }
      return ticks;
    }
    const stride = Math.max(1, Math.ceil(30 * span / length));
    // Use intermediate ticks again when zooming leaves fewer than three decade marks.
    const majorOnly = preferDecades && Math.floor(max) - Math.ceil(min) >= 2;
    const multiples = stride > 1 || majorOnly ? [1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let exponent = Math.floor(min / stride) * stride; exponent <= max; exponent += stride) {
      for (const multiple of multiples) {
        const position = (exponent + Math.log10(multiple) - min) / span;
        if (position < 0 || position > 1) continue;
        const priority = multiple === 1 ? 0 : [2, 5].includes(multiple) ? 1 : 2;
        const text = exponent < -3 || exponent > 4 ? `${multiple}e${exponent}` : number(multiple * 10 ** exponent);
        ticks.push({ position, text, priority });
      }
    }
    return ticks.sort((first, second) => first.priority - second.priority);
  }

  function grid(ticks, length, measureTick, draw) {
    const labels = [];
    const lines = [];
    const sparse = ticks.filter(({ priority }) => priority < 2).length < 3;
    for (const tick of ticks) {
      const center = tick.position * length;
      if (lines.some((other) => Math.abs(center - other) < 5)) continue;
      lines.push(center);
      const half = measureTick(tick.text) / 2;
      const fits = (tick.priority !== 2 || sparse) && labels.every((other) => Math.abs(center - other.center) >= half + other.half + 9);
      if (fits) labels.push({ center, half });
      draw(center, fits ? tick.text : '', fits ? '#31535c' : '#1f4049');
    }
  }

  function drawAxes(svg, width, height, spec, domain, view, exporting) {
    const size = exporting ? 15 : width < 350 ? 11 : 12;
    const preferDecades = spec.kind === 'psdProfile';
    const textWidth = measure(size);
    const top = domain.linear ? size * 2.3 : size * 1.2;
    const bottom = height - size * 3.5;
    const yTicks = domain.linear ? [0, 0.25, 0.5, 0.75, 1].map((part) => ({
      position: part * 0.9, text: number(part * domain.highest, 4),
    })) : logTicks(domain.low, domain.high, bottom - top, preferDecades);
    const left = Math.ceil(Math.max(size, ...yTicks.map(({ text }) => textWidth(text)))) + size * 2.5;
    const xTicks = logTicks(view.min, view.max, Math.max(50, width - left), preferDecades);
    const right = width - Math.max(size, ...xTicks.map(({ text }) => textWidth(text) / 2 + 3));
    const axes = element(svg, 'g', { 'font-size': size, 'font-family': mono, fill: muted });
    grid(xTicks, right - left, textWidth, (offset, text, color) => {
      const x = left + offset;
      line(axes, x, top, x, bottom, color);
      if (text) label(axes, text, x, bottom + size * 1.1, { 'text-anchor': 'middle' });
    });
    grid(yTicks, bottom - top, () => size, (offset, text, color) => {
      const y = bottom - offset;
      line(axes, left, y, right, y, color);
      if (text) label(axes, text, left - 7, y, { 'text-anchor': 'end' });
    });
    line(axes, left, top, left, bottom, '#588088');
    line(axes, left, bottom, right, bottom, '#588088');
    const titles = element(svg, 'g', { 'text-anchor': 'middle', 'font-size': size + 1, fill: foreground });
    label(titles, '频率 (Hz)', (left + right) / 2, height - size * 0.75);
    label(titles, spec.yTitle, 0, 0, { transform: `translate(${size * 0.65} ${(top + bottom) / 2}) rotate(-90)` });
    if (domain.linear) label(titles, '含零值 · 纵轴为线性', right, size, { 'text-anchor': 'end', fill: muted });
    const xAt = (frequency) => left + (right - left) * ((Math.log10(frequency) - view.min) / (view.max - view.min));
    const yAt = (level) => {
      const position = domain.linear ? (level / domain.highest) * 0.9 : (Math.log10(level) - domain.low) / (domain.high - domain.low);
      return bottom - (bottom - top) * position;
    };
    return { xAt, yAt, left, right, top, bottom, size, textWidth };
  }

  function drawTrace(layer, profile, axes, linear, highlight, points, obstacles) {
    const { xAt, yAt, left, right } = axes;
    const { color, segments, dash } = profile;
    const group = element(layer, 'g', { 'data-curve': profile.id, opacity: highlight || profile.active ? 1 : 0.75 });
    const thickness = profile.active ? 2.8 : 1.9;
    const markers = [];
    const breaks = [];
    let previous;
    for (const segment of segments) {
      const { startFrequency, endFrequency, startLevel, endLevel } = segment;
      const start = xAt(startFrequency);
      const end = xAt(endFrequency);
      if (previous && startFrequency > previous.endFrequency) {
        const previousX = xAt(previous.endFrequency);
        const gapWidth = start - previousX;
        const gap = previousX < left ? start - Math.min(10, gapWidth / 2) : previousX + Math.min(10, gapWidth / 2);
        if (gap >= left && gap <= right) {
          breaks.push({ x: gap, y: yAt(previousX < left ? startLevel : previous.endLevel),
            text: `空档 ${previous.endFrequency}–${startFrequency} Hz` });
        }
      }
      previous = segment;
      if (end < left || start > right) continue;
      const first = Math.max(left, start);
      const last = Math.min(right, end);
      const steps = linear && startLevel !== endLevel ? Math.max(1, Math.ceil((last - first) / 2)) : 1;
      let path = '';
      let lastY;
      for (let step = 0; step <= steps; step += 1) {
        const x = first + ((last - first) * step) / steps;
        const position = end === start ? step : (x - start) / (end - start);
        const y = yAt(interpolateLevel(segment, position));
        path += `${step ? 'L' : 'M'}${x},${y}`;
        if (obstacles && step > 0) {
          const x1 = x - (last - first) / steps;
          obstacles.push({ x1, x2: x, y1: lastY, y2: y });
        }
        lastY = y;
      }
      const trace = element(group, 'path', { d: path, fill: 'none', stroke: color, 'stroke-width': thickness });
      if (dash?.length) trace.setAttribute('stroke-dasharray', dash.join(' '));
      for (const [frequency, level] of [[startFrequency, startLevel], [endFrequency, endLevel]]) {
        const x = xAt(frequency);
        if (x < left || x > right) continue;
        const marker = markers.at(-1);
        if (marker?.frequency === frequency && marker.level === level) continue;
        markers.push({ x, y: yAt(level), frequency, level, color, active: profile.active });
      }
    }
    for (const { x, y } of markers) {
      element(group, 'circle', { cx: x, cy: y, r: profile.active ? 3.3 : 2.5, fill: color, stroke: background });
    }
    for (const { x, y, text } of breaks) {
      obstacles?.push({ x1: x - 6, x2: x + 6, y1: y, y2: y });
      const glyph = element(group, 'g', { transform: `translate(${x} ${y})`, 'data-gap': text });
      const slash = 'M-5,5 L-1,-5 M1,5 L5,-5';
      element(glyph, 'path', { d: slash, stroke: background, 'stroke-width': 5 });
      element(glyph, 'path', { d: slash, stroke: color, 'stroke-width': 1.6 });
      element(glyph, 'title', {}, text);
    }
    points.push(...markers);
  }

  function overlapsLine({ x1, x2, y1, y2 }, left, right, top, bottom) {
    if (x2 < left || x1 > right) return false;
    const slope = x1 === x2 ? 0 : (y2 - y1) / (x2 - x1);
    const start = x1 < left ? y1 + (left - x1) * slope : y1;
    const end = x2 > right ? y2 - (x2 - right) * slope : y2;
    return Math.min(start, end) <= bottom && Math.max(start, end) >= top;
  }

  function drawLabels(layer, points, axes, obstacles, isPsd) {
    const { size, textWidth, top, bottom, left, right } = axes;
    const used = points.map(({ x, y }) => ({ x, y, half: 4, height: 4 }));
    const height = size / 2 + 3;
    const labels = element(layer, 'g', { 'font-family': mono, 'font-size': size, 'text-anchor': 'middle' });
    function place(point, text) {
      const half = textWidth(text) / 2 + 4;
      if (2 * half > right - left) return false;
      const offsets = [[0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
      for (const [side, sign] of offsets) {
        const x = clamp(point.x + side * half, left + half, right - half);
        const y = point.y + sign * (height + 6);
        if (y - height < top || y + height > bottom) continue;
        if (used.some((box) => Math.abs(box.x - x) < half + box.half + 1 && Math.abs(box.y - y) < height + box.height + 1)) continue;
        if (obstacles.some((segment) => overlapsLine(segment, x - half, x + half, y - height, y + height))) continue;
        used.push({ x, y, half, height });
        label(labels, text, x, y, { fill: point.color, 'paint-order': 'stroke', stroke: background, 'stroke-width': 4 });
        return true;
      }
      return false;
    }

    points.sort((first, second) => Number(second.active) - Number(first.active));
    for (const point of points) {
      const frequency = `${number(point.frequency, 5)} Hz`;
      const text = `${frequency} · ${number(point.level, isPsd ? 8 : 5)}`;
      if (!place(point, text) && isPsd) place(point, frequency);
    }
  }

  function render(parent, spec, domain, view, width, height, exporting = false) {
    const axes = drawAxes(parent, width, height, spec, domain, view, exporting);
    const { left, top, right, bottom } = axes;
    const visible = spec.series.filter(({ segments }) => intersectsView(segments, view));
    if (!visible.length) {
      const message = element(parent, 'g', { 'text-anchor': 'middle', 'font-size': axes.size + 2,
        fill: foreground, stroke: background, 'stroke-width': 5, 'paint-order': 'stroke' });
      const center = (left + right) / 2;
      const middle = (top + bottom) / 2;
      label(message, '当前视窗无频段', center, exporting ? middle : middle - 11);
      if (!exporting) label(message, '拖动平移或重置缩放', center, middle + 11, { fill: muted, 'font-size': axes.size });
      return axes;
    }
    const id = `plot-frame-${++chartId}`;
    const clip = element(parent, 'clipPath', { id });
    element(clip, 'rect', { x: left, y: top - 4, width: right - left, height: bottom - top + 8 });
    const layer = element(parent, 'g', { 'clip-path': `url(#${id})` });
    const points = [];
    const obstacles = spec.showLabels ? [] : undefined;
    const highlightAll = !visible.some((profile) => profile.active);
    const ordered = visible.sort((first, second) => Number(first.active) - Number(second.active));
    for (const profile of ordered) drawTrace(layer, profile, axes, domain.linear, highlightAll, points, obstacles);
    if (spec.showLabels) drawLabels(layer, points, axes, obstacles, spec.kind === 'psdProfile');
    return axes;
  }

  function exportedSvg(spec, domain, view) {
    const width = 1080;
    const inset = 30;
    const plotHeight = spec.kind === 'psdProfile' ? width / 2 : 510;
    const svg = element(null, 'svg', { width, 'font-family': font, fill: foreground });
    const backdrop = element(svg, 'rect', { width, fill: background });
    const partial = view.min > domain.min || view.max < domain.max;
    const title = `${spec.title || spec.yTitle}${partial ? ' · 局部视窗' : ''}`;
    element(svg, 'title', {}, title);
    label(svg, title, inset, 37, { 'font-size': 24, 'font-weight': 600 });
    const scale = domain.linear ? '频率对数 · 量级线性' : '双对数坐标';
    const scope = partial ? `${viewRange(view)}　${scale}` : scale;
    label(svg, scope, width - inset, 37, { 'font-size': 15, fill: muted, 'text-anchor': 'end' });
    const graph = element(svg, 'g', { transform: `translate(${inset} 70)` });
    render(graph, spec, domain, view, width - inset * 2, plotHeight, true);
    const textWidth = measure(16, font);
    let y = 70 + plotHeight + 20;
    line(svg, inset, y, width - inset, y, '#31535c');
    for (const profile of spec.series) {
      y += 28;
      line(svg, inset, y, inset + 54, y, profile.color, profile.active ? 3 : 2, profile.dash);
      const legend = element(svg, 'g', { 'font-size': 16 });
      const outside = !intersectsView(profile.segments, view);
      const text = [profile.name, profile.context, outside && '视窗内无频段'].filter(Boolean).join('　');
      const result = partial && profile.resultText ? `全谱 ${profile.resultText}` : profile.resultText;
      const room = width - inset * 2 - 100 - textWidth(result || '');
      if (result) label(legend, result, width - inset, y, { 'text-anchor': 'end' });
      let chunk = '';
      for (const character of text) {
        if (chunk && textWidth(chunk + character) > room) {
          label(legend, chunk, inset + 72, y);
          chunk = '';
          y += 22;
        }
        chunk += character;
      }
      label(legend, chunk, inset + 72, y);
      y += 9;
    }
    const height = y + inset;
    backdrop.setAttribute('height', height);
    svg.setAttribute('height', height);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    return new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' });
  }

  async function rasterize(svg) {
    const image = new Image();
    const url = URL.createObjectURL(svg);
    try {
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth * 2;
      canvas.height = image.naturalHeight * 2;
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('图片过大，无法生成 PNG。');
      return blob;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function download(spec, domain, view, format) {
    if (!domain || !['svg', 'png'].includes(format)) return;
    const svg = exportedSvg(spec, domain, view);
    const file = format === 'png' ? await rasterize(svg) : svg;
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = `${spec.title || '振动曲线'}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function create(host) {
    const svg = element(host, 'svg', { width: '100%', height: '100%', 'aria-hidden': 'true', 'font-family': font });
    svg.style.cssText = 'display:block;touch-action:pan-y pinch-zoom;user-select:none;cursor:crosshair';
    const tooltip = document.createElement('div');
    tooltip.setAttribute('role', 'status');
    tooltip.setAttribute('aria-atomic', 'true');
    tooltip.style.cssText = `position:absolute;z-index:2;max-width:calc(100% - 8px);max-height:calc(100% - 8px);overflow:auto;overflow-wrap:anywhere;pointer-events:none;background:#071f27f5;color:${foreground};border:1px solid #54737a;border-radius:7px;padding:7px 10px;font:12px/1.55 ${mono};box-sizing:border-box`;
    host.append(tooltip);
    host.tabIndex = 0;
    host.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End Escape Plus - 0');
    let spec;
    let domain;
    let view;
    let axes;
    let cursor;
    let selected;
    let drag;

    function hide() {
      selected = undefined;
      cursor?.replaceChildren();
      tooltip.hidden = true;
    }

    function resize() {
      hide();
      svg.replaceChildren();
      const { width, height } = svg.getBoundingClientRect();
      axes = undefined;
      if (width < 130 || height < 100) return;
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      element(svg, 'rect', { width, height, fill: background });
      if (!domain) {
        for (let index = 1; index < 5; index += 1) {
          line(svg, 12, height * index / 5, width - 12, height * index / 5, '#25454e');
          line(svg, width * index / 5, 12, width * index / 5, height - 12, '#25454e');
        }
        label(svg, spec?.message || '等待有效输入', width / 2, height / 2, {
          'text-anchor': 'middle', 'font-size': 13, fill: muted, stroke: background, 'stroke-width': 5, 'paint-order': 'stroke',
        });
        return;
      }
      axes = render(svg, spec, domain, view, width, height);
      cursor = element(svg, 'g', { 'pointer-events': 'none' });
    }

    function update(next) {
      spec = next;
      const nextDomain = spec.series.length ? domains(spec) : undefined;
      if (domain?.frequencies[0] !== nextDomain?.frequencies[0] || domain?.frequencies.at(-1) !== nextDomain?.frequencies.at(-1)) {
        view = nextDomain;
      }
      domain = nextDomain;
      resize();
    }

    function inspect(frequency) {
      if (!axes) return;
      selected = frequency;
      cursor.replaceChildren();
      const { left, right, top, bottom, xAt, yAt } = axes;
      const x = xAt(frequency);
      const rows = spec.series.map((profile) => ({ profile, levels: levelsAt(profile.segments, frequency) }));
      const primary = rows.find(({ profile, levels }) => profile.active && levels.length) || rows.find(({ levels }) => levels.length);
      line(cursor, x, top, x, bottom, muted, 1, [4, 3]);
      if (primary) {
        for (const level of primary.levels) line(cursor, left, yAt(level), right, yAt(level), muted, 1, [4, 3]);
      }
      const heading = document.createElement('strong');
      heading.textContent = `${number(frequency, 9)} Hz`;
      heading.style.cssText = 'display:block;position:sticky;top:0;background:#071f27';
      tooltip.replaceChildren(heading);
      for (const { profile, levels } of rows) {
        const row = document.createElement('div');
        row.style.color = profile.color;
        const values = levels.map((level) => number(level, 9));
        const inside = frequency > profile.segments[0].startFrequency && frequency < profile.segments.at(-1).endFrequency;
        const reading = values.length ? `${values.join(' → ')} ${spec.unit}` : inside ? '空档' : '频段外';
        row.textContent = `${profile.name}　${reading}`;
        tooltip.append(row);
        for (const level of levels) {
          element(cursor, 'circle', { cx: x, cy: yAt(level), r: 4.3, fill: background, stroke: profile.color, 'stroke-width': 2 });
        }
      }
      tooltip.hidden = false;
      tooltip.style.pointerEvents = tooltip.scrollHeight > tooltip.clientHeight ? 'auto' : 'none';
      const width = host.clientWidth;
      const tipWidth = tooltip.offsetWidth;
      tooltip.style.left = `${clamp(x + tipWidth + 12 <= width ? x + 8 : x - tipWidth - 8, 4, width - tipWidth - 4)}px`;
      const nearTop = primary && yAt(primary.levels[0]) < (top + bottom) / 2;
      const lower = Math.max(4, host.clientHeight - tooltip.offsetHeight - 4);
      tooltip.style.top = nearTop ? `${lower}px` : '4px';
    }

    function setView(min, span) {
      const start = clamp(min, domain.min, domain.max - span);
      view = span >= domain.max - domain.min ? domain : { min: start, max: start + span };
      resize();
    }

    function zoom(factor, anchor = 0.5) {
      if (!domain || !Number.isFinite(factor) || factor <= 0) return;
      const full = domain.max - domain.min;
      const current = view.max - view.min;
      const span = clamp(current / factor, full / 128, full);
      setView(view.min + anchor * (current - span), span);
    }

    function reset() {
      view = domain;
      resize();
    }

    function point(event) {
      const rect = svg.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    function move(event) {
      if (!axes) return;
      const { x, y } = point(event);
      const { left, right, top, bottom, xAt } = axes;
      if (drag && view.max - view.min < domain.max - domain.min && Math.abs(x - drag.start) > 3) {
        const span = view.max - view.min;
        setView(drag.min - (x - drag.start) / (right - left) * span, span);
        return;
      }
      if (x < left || x > right || y < top - 5 || y > bottom + 5) return hide();
      const position = (x - left) / (right - left);
      let frequency = 10 ** (view.min + position * (view.max - view.min));
      let distance = event.altKey ? 0 : event.pointerType === 'touch' ? 10 : 5;
      for (const endpoint of domain.frequencies) {
        const pixel = xAt(endpoint);
        if (pixel >= left && pixel <= right && Math.abs(pixel - x) <= distance) {
          frequency = endpoint;
          distance = Math.abs(pixel - x);
        }
      }
      if (frequency > 0 && Number.isFinite(frequency)) inspect(frequency);
      else hide();
    }

    svg.addEventListener('pointerdown', (event) => {
      if (!axes || !event.isPrimary || event.button !== 0) return;
      const { x } = point(event);
      drag = { start: x, min: view.min };
      svg.setPointerCapture(event.pointerId);
      move(event);
    });
    svg.addEventListener('pointermove', move);
    svg.addEventListener('lostpointercapture', () => { drag = undefined; });
    host.addEventListener('pointerleave', (event) => { if (event.pointerType !== 'touch' && !drag) hide(); });
    svg.addEventListener('pointercancel', hide);
    host.addEventListener('blur', hide);
    svg.addEventListener('wheel', (event) => {
      if (!event.ctrlKey || !axes) return;
      event.preventDefault();
      zoom(event.deltaY < 0 ? 1.25 : 0.8, clamp((point(event).x - axes.left) / (axes.right - axes.left), 0, 1));
    }, { passive: false });
    host.addEventListener('keydown', (event) => {
      if (!axes || event.ctrlKey || event.metaKey || event.altKey) return;
      const { key } = event;
      if (key === 'Escape') return hide();
      if (key === '0') return reset();
      if (key === '+' || key === '=') return zoom(1.5);
      if (key === '-') return zoom(1 / 1.5);
      if ((key === 'ArrowUp' || key === 'ArrowDown') && tooltip.scrollHeight > tooltip.clientHeight) {
        event.preventDefault();
        tooltip.scrollTop += key === 'ArrowUp' ? -42 : 42;
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      const endpoints = domain.frequencies;
      const backwards = key === 'ArrowLeft';
      let frequency;
      if (key === 'Home') frequency = endpoints[0];
      else if (key === 'End') frequency = endpoints.at(-1);
      else if (backwards) frequency = endpoints.findLast((value) => value < (selected ?? Infinity)) ?? endpoints[0];
      else frequency = endpoints.find((value) => value > (selected ?? 0)) ?? endpoints.at(-1);
      const position = Math.log10(frequency);
      if (position < view.min || position > view.max) {
        const span = view.max - view.min;
        setView(position - span / 2, span);
      }
      inspect(frequency);
    });
    if (globalThis.ResizeObserver) new ResizeObserver(resize).observe(host);
    else window.addEventListener('resize', resize);
    return { update, resize, zoom, reset, download: (format) => download(spec, domain, view, format) };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { domains, levelsAt, intersectsView, viewRange };
  else globalThis.VibrationPlot = { create };
})();
