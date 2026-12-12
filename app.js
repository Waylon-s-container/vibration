(() => {
  'use strict';

  const calc = globalThis.VibrationConversions;
  const curveEditor = globalThis.VibrationCurveEditor;
  const curveColors = ['#61e6c2', '#ffcb7d', '#99c6ff', '#f8a4c5', '#c4b0f4', '#f2ab8a'];
  const curveDashes = [[8, 4], [2, 4], [10, 3, 2, 3], [5, 4], [9, 3, 2, 3, 2, 3]];
  const byId = (id) => document.getElementById(id);
  const converter = byId('converter');
  const mode = converter?.dataset.mode;
  const modes = {
    random: {
      input: {
        curveLabel: 'PSD 曲线', heading: 'PSD 值 / 斜率', initialUnit: 'db',
        nextUnit(band, previous) {
          return previous.unit === 'db' && previous.endFrequency === band.startFrequency ? 'db' : band.unit;
        },
        units: {
          db: { name: 'dB/oct', label: '斜率', range: 'signed', nextAfterFirst: 'g2' },
          g2: { name: 'g²/Hz', label: 'PSD 值' },
          si: { name: '(m/s²)²/Hz', label: 'PSD 值' },
        },
      },
      build: calc.integratePsdBands,
      reference: { code: 'MISSING_PSD_REFERENCE', label: 'PSD' },
      resultTitle: '总均方根加速度', chartTitle: 'PSD 频谱', tableTitle: '各频段均方值贡献',
      note: '斜率段需要相接的 PSD 值。频段之间如有空档，空档不计入 RMS。',
    },
    sine: {
      input: {
        curveLabel: '正弦振动曲线', heading: '振动量级 (0–P)', initialUnit: 'mm',
        units: {
          mm: { name: 'mm', label: '位移峰值', range: 'nonnegative' },
          g: { name: 'g', label: '加速度峰值', range: 'nonnegative' },
        },
      },
      build: calc.buildSineBands,
      resultTitle: '最大加速度峰值', chartTitle: '正弦振动曲线', tableTitle: '频段端点',
      note: '每段内保持所填单位的峰值恒定。位移和加速度均采用 0–P（从零到峰值）。',
    },
    shock: {
      input: {
        curveLabel: '冲击曲线', heading: '冲击量级 / 斜率', initialUnit: 'db',
        units: {
          db: { name: 'dB/oct', label: '斜率', range: 'signed', nextAfterFirst: 'g' },
          bel: { name: 'B/oct', label: '斜率', range: 'signed', nextAfterFirst: 'g' },
          g: { name: 'g', label: '冲击量级' },
          gEndpoints: { name: '双端 g', symbol: 'g', label: '起点量级', endLabel: '终点量级' },
        },
      },
      build: calc.buildShockBands,
      reference: { code: 'MISSING_SHOCK_REFERENCE', label: '冲击量级（g）' },
      resultTitle: '最大冲击量级', chartTitle: '冲击响应谱', tableTitle: '频段端点与斜率',
      note: '斜率段使用同一曲线中相接频段的冲击量级。选择「双端 g」可按两端量级计算斜率。',
    },
  };

  if (!Object.hasOwn(modes, mode)) return;

  const config = modes[mode];
  const isPsd = mode === 'random';
  const isSine = mode === 'sine';
  const resultPrecision = isPsd ? 9 : 6;
  const displayUnits = isPsd ? ['g²/Hz', '(m/s²)²/Hz'] : isSine ? ['g', 'mm'] : ['g'];
  const copyText = isPsd ? '复制结果' : '复制峰值';
  const colorFor = (id) => curveColors[(id - 1) % curveColors.length];

  function icon(path) {
    return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  }

  byId('data-tools').innerHTML = `
    <input type="file" id="data-file" accept=".csv,.xlsx,.json" hidden>
    <button type="button" id="import-data" aria-label="导入数据" title="导入 CSV、Excel 或 JSON 频段文件">${icon('M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5')}<span>导入<span class="data-word">数据</span></span></button>
    <details class="menu">
      <summary id="export-data" aria-label="导出数据">${icon('M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5')}<span>导出<span class="data-word">数据</span></span>${icon('m7 10 5 5 5-5')}</summary>
      <div class="menu-options">
        <button type="button" data-export="xlsx">Excel (.xlsx)</button>
        <button type="button" data-export="csv">CSV (.csv)</button>
        <button type="button" data-export="json">JSON (.json)</button>
      </div>
    </details>`;

  converter.innerHTML = `
    <p id="file-feedback" role="status" hidden></p>
    <div class="calculator-grid">
      <form class="input-card" id="conversion-form" aria-labelledby="parameter-title" novalidate>
        <div class="input-heading">
          <h2 id="parameter-title">频段录入</h2>
          <span id="save-status" role="status"></span>
          <div class="history-controls">
            <button id="undo" type="button" aria-label="撤销" title="撤销 (Ctrl+Z)">${icon('M8 4 3 9l5 5M3 9h11a6 6 0 0 1 0 12h-3')}</button>
            <button id="redo" type="button" aria-label="重做" title="重做 (Ctrl+Y)">${icon('m16 4 5 5-5 5M21 9H10a6 6 0 1 0 0 12h3')}</button>
          </div>
        </div>
        <button id="resolve-conflict" type="button" hidden>用本页数据覆盖本地记录</button>
        <div class="profile-curve-controls" id="curve-editor" role="group"></div>
        <div class="profile-editor" id="profile-editor"></div>
        <p class="form-feedback" id="form-feedback" role="status" hidden></p>
        <p class="form-note" id="form-note"></p>
        <a class="jump-to-result" href="#result-card">查看结果与曲线 ${icon('M12 4v16m-6-6 6 6 6-6')}</a>
      </form>
      <section class="result-card" id="result-card" aria-labelledby="result-title">
        <div class="result-heading">
          <h2 id="result-title">${config.resultTitle}</h2>
          <button class="copy-button" id="copy-result" type="button" title="复制完整精度的数值和单位" disabled>${icon('M8 8h12v13H8zM4 16V3h12')}<span id="copy-label">${copyText}</span></button>
        </div>
        <div class="readout" role="status" aria-atomic="true">
          <div class="result-line"><span id="result-value">—</span><span id="result-unit"></span></div>
          <div class="result-context"><span id="profile-result-name"></span><span id="result-context"></span><span id="result-equivalent" hidden></span></div>
          <p id="draft-state" hidden></p>
        </div>
        <figure class="chart" id="chart"></figure>
        <div class="result-table-wrap">
          <table class="profile-breakdown" id="profile-breakdown" hidden>
            <caption>${config.tableTitle}</caption>
            <thead><tr></tr></thead><tbody></tbody>
          </table>
        </div>
        <div id="sine-crossovers" hidden></div>
      </section>
    </div>`;

  const profile = globalThis.VibrationProfileEditor.create(byId('profile-editor'), byId('curve-editor'), {
    input: config.input, readNumber, colorFor, format: formatNumber,
    validateBands: (bands) => evaluateCurve(bands, false).error,
    onChange: () => {
      editingField = undefined;
      workspace.change();
      refresh();
    },
    onSelect: () => { workspace.select(); refresh(); },
    onDraft: () => { workspace.draft(); refresh({ activeOnly: true }); },
    onRename: renameCurve,
  });
  const workspace = globalThis.VibrationWorkspace.create(mode, profile, {
    confirmDiscard: () => window.confirm('这次操作会覆盖尚未确认的草稿。继续操作？'),
  });
  const { editor } = profile;
  const chart = globalThis.VibrationChartPanel.create(byId('chart'), {
    mode, title: config.chartTitle, icon, displayUnits,
    onSwitchUnit: () => {
      levelUnit = levelUnit === displayUnits[0] ? displayUnits[1] : displayUnits[0];
      refresh();
    },
  });
  const copyButton = byId('copy-result');
  const copyLabel = byId('copy-label');
  const fileInput = byId('data-file');
  const fileFeedback = byId('file-feedback');
  let levelUnit = displayUnits[0];
  let result;
  let copyTimer;
  let series = [];
  let editingField;

  function formatNumber(value, precision = 6, signed = false) {
    const absolute = Math.abs(value);
    let text = String(Number(value.toPrecision(precision)));
    if (absolute && (absolute < 0.0001 || absolute >= 1e7)) {
      const [coefficient, exponent] = value.toExponential(precision - 1).split('e');
      text = `${Number(coefficient)}e${exponent}`;
    }
    return signed && value > 0 ? `+${text}` : text;
  }

  function readNumber(input) {
    const { label, range } = input.dataset;
    const text = input.value.trim()
      .replace(/[\uFF01-\uFF5E]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
      .replaceAll('−', '-');
    if (!text) return { missing: { input, message: `请输入${label}。` } };
    const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
    let message;
    if (!Number.isFinite(number) || (number === 0 && /[1-9]/.test(text.split(/[eE]/)[0]))) {
      message = `${label}必须是可表示的有限数值。`;
    } else if (range === 'positive' && number <= 0) {
      message = `${label}必须大于 0。`;
      if (number < 0 && input.matches('[data-mode="random"] #profile-value')) {
        message += '输入负斜率时，请将单位切换为 dB/oct。';
      }
    } else if (range === 'nonnegative' && number < 0) {
      message = `${label}必须大于或等于 0。`;
    }
    return message ? { error: { input, message } } : { number };
  }

  function evaluateCurve(bands, preview) {
    if (!bands.length) return {};
    try {
      const { segments, rmsG, rmsSi } = config.build(bands);
      const start = segments[0].startFrequency;
      const end = segments.at(-1).endFrequency;
      const gaps = segments.filter((segment, i) => i > 0 && segment.startFrequency > segments[i - 1].endFrequency).length;
      const context = `${start}–${end} Hz · ${segments.length} 段${gaps ? ` · ${gaps} 处空档` : ''}`;
      if (isPsd) {
        const si = levelUnit === displayUnits[1];
        const levels = segments.map((segment) => ({
          ...segment,
          startLevel: si ? calc.convertPsd(segment.startLevel, 'g2', 'si') : segment.startLevel,
          endLevel: si ? calc.convertPsd(segment.endLevel, 'g2', 'si') : segment.endLevel,
          area: si ? calc.convertPsd(segment.area, 'g2', 'si') : segment.area,
          // Compute the fraction before display-unit conversion or rounding.
          percent: (Math.sqrt(segment.area) / rmsG) ** 2 * 100,
        }));
        const equivalent = si ? `${formatNumber(rmsG, resultPrecision)} g RMS` : `${formatNumber(rmsSi, resultPrecision)} m/s² RMS`;
        return { result: {
          value: si ? rmsSi : rmsG, unit: si ? 'm/s² RMS' : 'g RMS',
          equivalent: `= ${equivalent}`, context, segments: levels,
        } };
      }

      const inMillimeters = levelUnit === 'mm';
      const levels = segments.map((segment) => ({
        ...segment,
        startLevel: inMillimeters ? segment.startMm : segment.startG,
        endLevel: inMillimeters ? segment.endMm : segment.endG,
      }));
      const peak = levels.reduce((max, { startLevel, endLevel }) => Math.max(max, startLevel, endLevel), 0);
      return { result: { value: peak, unit: levelUnit, context, segments: levels } };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      if (config.reference && error.code === config.reference.code) {
        const { label } = config.reference;
        const note = bands.length === 1
          ? `${preview ? '添加首段后' : '首段已暂存'}，请从 ${bands[0].endFrequency} Hz 开始下一段并填写 ${label}。`
          : `第 ${error.row + 1} 段缺少参考值。请在相接频段中填写 ${label}。`;
        return { pending: { message: `等待相接频段的 ${label}`, note } };
      }
      return { error };
    }
  }

  function renderBreakdown() {
    const table = byId('profile-breakdown');
    table.hidden = !result;
    if (!result) {
      table.tBodies[0].replaceChildren();
      return;
    }
    const unit = levelUnit;
    const level = isPsd ? ' PSD' : '';
    const endpointPrecision = isPsd ? 8 : 6;
    const columns = [['频段', 'Hz'], [`起点${level}`, unit, endpointPrecision], [`终点${level}`, unit, endpointPrecision]];
    if (isPsd) columns.push(['均方值', unit === displayUnits[0] ? 'g²' : '(m/s²)²', resultPrecision], ['占比', '%']);
    if (mode === 'shock') columns.push(['斜率', 'dB/oct'], ['斜率', 'B/oct']);
    table.tHead.rows[0].innerHTML = columns.map(([title, symbol]) =>
      `<th scope="col">${title}<span>${symbol}</span></th>`).join('');
    table.tBodies[0].innerHTML = result.segments.map((segment) => {
      const { startFrequency, endFrequency, startLevel, endLevel, area, percent, slopeDb } = segment;
      const values = [startLevel, endLevel];
      if (isPsd) values.push(area, percent);
      if (mode === 'shock') values.push(slopeDb, slopeDb / 10);
      const cells = values.map((value, i) => {
        const [title, symbol, precision] = columns[i + 1];
        return `<td title="${value} ${symbol}" data-label="${title} (${symbol})">${formatNumber(value, precision, mode === 'shock' && i >= 2)}</td>`;
      });
      return `<tr><th scope="row">${startFrequency}–${endFrequency}</th>${cells.join('')}</tr>`;
    }).join('');
  }

  function renderCrossovers(bands) {
    const block = byId('sine-crossovers');
    const lines = [];
    for (let index = 1; index < bands.length; index += 1) {
      const previous = bands[index - 1];
      const next = bands[index];
      if (previous.unit === next.unit) continue;
      const [displacement, acceleration] = previous.unit === 'mm' ? [previous, next] : [next, previous];
      let frequency;
      try {
        const hz = calc.sineCrossover(displacement.value, acceleration.value);
        frequency = hz === null ? '无唯一正交越频率' : `<span title="${hz} Hz">${formatNumber(hz)} Hz</span>`;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        frequency = '超出计算范围';
      }
      const boundary = previous.endFrequency === next.startFrequency
        ? `交界 ${next.startFrequency} Hz` : `空档 ${previous.endFrequency}–${next.startFrequency} Hz`;
      lines.push(`<p>第 ${index}、${index + 1} 段 · ${boundary}<strong>${frequency}</strong></p>`);
    }
    block.hidden = !lines.length;
    block.innerHTML = lines.length ? `<h3>理论交越频率</h3>${lines.join('')}` : '';
  }

  function showWorkspaceState() {
    byId('undo').disabled = !workspace.canUndo;
    byId('redo').disabled = !workspace.canRedo;
    const status = byId('save-status');
    status.textContent = workspace.status;
    status.classList.toggle('is-warning', workspace.failed);
    byId('resolve-conflict').hidden = !workspace.conflicted;
  }

  function renameCurve() {
    workspace.rename();
    showWorkspaceState();
    const name = curveEditor.displayName(editor.active);
    byId('profile-result-name').textContent = name;
    const current = series.find((item) => item.active);
    current.name = name;
    chart.rename(current);
  }

  function showResult({ error, pending }, draft, bands) {
    const feedback = byId('form-feedback');
    const state = byId('draft-state');
    const value = byId('result-value');
    profile.showError(draft ? undefined : error?.row);
    feedback.hidden = !error || Boolean(draft);
    feedback.textContent = error?.message ?? '';
    byId('form-note').textContent = pending?.note ?? config.note;
    byId('result-title').textContent = levelUnit === 'mm' ? '最大位移峰值' : config.resultTitle;
    byId('profile-result-name').textContent = curveEditor.displayName(editor.active);
    value.textContent = result ? formatNumber(result.value, resultPrecision) : '—';
    value.title = result ? `${result.value} ${result.unit}` : '';
    byId('result-unit').textContent = result?.unit ?? '';
    byId('result-context').textContent = result?.context ?? pending?.message ?? (error ? '等待有效输入' : '等待录入频段');
    byId('result-equivalent').hidden = !result?.equivalent;
    byId('result-equivalent').textContent = result?.equivalent ?? '';
    state.hidden = !draft;
    const action = editor.active.data.editingIndex === null ? '添加频段' : '保存修改';
    state.textContent = error ? `草稿待补全 · ${error.message}` : `草稿预览 · 点击「${action}」确认`;
    copyButton.disabled = !result;
    clearTimeout(copyTimer);
    copyLabel.textContent = copyText;
    renderBreakdown();
    if (isSine) renderCrossovers(result ? bands : []);
  }

  function refresh({ activeOnly = false } = {}) {
    showWorkspaceState();
    const draft = profile.preview();
    series = editor.curves.map((curve, index) => {
      const active = curve === editor.active;
      if (activeOnly && !active) return series[index];
      const preview = active && Boolean(draft);
      const bands = preview ? draft.bands : curve.data.bands;
      const evaluated = preview && draft.error ? { error: draft.error } : evaluateCurve(bands, preview);
      if (active) {
        result = evaluated.result;
        showResult(evaluated, draft, bands);
      }
      const { id } = curve;
      const { value, unit, context, segments } = evaluated.result ?? {};
      let resultText = '待录入';
      if (evaluated.result) resultText = `${formatNumber(value, resultPrecision)} ${unit}`;
      else if (evaluated.pending) resultText = '待参考值';
      else if (evaluated.error) resultText = '待修正';
      return {
        id, name: curveEditor.displayName(curve), active, preview, context, segments, resultText,
        message: evaluated.pending?.message ?? (evaluated.error ? '请补全有效的频段数据' : ''),
        color: colorFor(id), dash: id === 1 ? [] : curveDashes[(id - 2) % curveDashes.length],
      };
    });
    chart.update(series, levelUnit);
  }

  byId('conversion-form').addEventListener('submit', (event) => {
    event.preventDefault();
    profile.commit();
  });
  // A focused, automatically filled input may still have a native undo entry from a previous band.
  byId('conversion-form').addEventListener('input', ({ target }) => {
    if (target.matches('input[type="text"]')) editingField = target;
  });
  byId('conversion-form').addEventListener('focusout', () => { editingField = undefined; });
  byId('profile-curve-name').addEventListener('focusout', () => workspace.endRename());

  function navigateHistory(action) {
    if (!workspace[action]()) return;
    fileMessage();
    chart.reset();
    refresh();
  }

  byId('undo').addEventListener('click', () => navigateHistory('undo'));
  byId('redo').addEventListener('click', () => navigateHistory('redo'));
  byId('resolve-conflict').addEventListener('click', () => {
    if (!window.confirm('用本页全部曲线和草稿覆盖其他页面保存的数据？')) return;
    workspace.resolveConflict();
    showWorkspaceState();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') document.querySelectorAll('.menu[open]').forEach(closeMenu);
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || event.target === editingField) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    navigateHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
  });

  function closeMenu(menu) {
    if (menu.contains(document.activeElement)) menu.querySelector('summary').focus({ preventScroll: true });
    menu.open = false;
  }

  document.addEventListener('click', ({ target }) => {
    for (const menu of document.querySelectorAll('.menu[open]')) {
      if (!menu.contains(target) || target.closest('button')) closeMenu(menu);
    }
  });

  function fileMessage(message = '', failed = false) {
    fileFeedback.textContent = message;
    fileFeedback.classList.toggle('is-warning', failed);
    fileFeedback.hidden = !message;
  }

  byId('import-data').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const [file] = fileInput.files;
    if (!file) return;
    fileMessage();
    fileInput.value = '';
    byId('import-data').disabled = true;
    try {
      const curves = await globalThis.VibrationDataFiles.importFile(mode, file);
      const hasData = editor.curves.length > 1 || editor.active.data.bands.length || profile.hasDrafts() || editor.active.name !== '曲线 1';
      if (hasData && !window.confirm(`用文件中的 ${curves.length} 条曲线替换本页的曲线和草稿？导入后可以撤销。`)) return;
      workspace.replace(curves);
      chart.reset();
      refresh();
      fileMessage(`已从「${file.name}」导入 ${curves.length} 条曲线。`);
    } catch (error) {
      fileMessage(`导入失败。${error.message}`, true);
    } finally {
      byId('import-data').disabled = false;
    }
  });

  for (const button of document.querySelectorAll('[data-export]')) {
    button.addEventListener('click', async () => {
      const format = button.dataset.export;
      fileMessage();
      if (profile.hasDrafts() && !window.confirm('存在尚未确认的草稿。只导出已添加的频段？')) return;
      const curves = editor.curves.map((curve, index) => ({
        // File formats number curves consecutively. Preserve a generated name across renumbering.
        name: !curve.name.trim() && curve.id !== index + 1 ? curveEditor.displayName(curve) : curve.name,
        bands: curve.data.bands,
      }));
      try {
        const blob = await globalThis.VibrationDataFiles.exportFile(mode, curves, format);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `${byId('tool-title').textContent}频段数据.${format}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      } catch (error) {
        fileMessage(`导出失败。${error.message}`, true);
      }
    });
  }

  copyButton.addEventListener('click', async () => {
    const current = result;
    if (!current) return;
    const text = `${current.value} ${current.unit}`;
    let copied;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      if (current !== result) return;
      const selection = document.createElement('textarea');
      selection.value = text;
      selection.readOnly = true;
      selection.className = 'clipboard-fallback';
      document.body.append(selection);
      selection.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        selection.remove();
        copyButton.focus({ preventScroll: true });
      }
    }
    if (current !== result) return;
    clearTimeout(copyTimer);
    copyLabel.textContent = copied ? '已复制' : '复制失败';
    copyTimer = setTimeout(() => { copyLabel.textContent = copyText; }, 1600);
  });

  refresh();
})();
