(() => {
  'use strict';

  function create(panel, { mode, title, icon, displayUnits, onSwitchUnit }) {
    const isPsd = mode === 'random';
    const isSine = mode === 'sine';
    const select = (selector) => panel.querySelector(selector);
    const fullscreenIcon = icon('M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
    const exitIcon = icon('M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5');
    panel.innerHTML = `
      <figcaption class="chart-heading">
        <span>${title}</span>
        ${displayUnits.length > 1 ? '<button id="switch-level-unit" type="button"></button>' : ''}
        <div class="chart-tools" role="group" aria-label="图表操作">
          <button type="button" id="toggle-labels" title="显示端点数值" aria-label="显示端点数值" aria-pressed="true">标注</button>
          <button type="button" id="zoom-in" aria-label="放大频率轴" title="放大频率轴 (+)">${icon('M4 12h16M12 4v16')}</button>
          <button type="button" id="zoom-out" aria-label="缩小频率轴" title="缩小频率轴 (−)">${icon('M4 12h16')}</button>
          <button type="button" id="zoom-reset" aria-label="重置缩放" title="重置缩放 (0)">${icon('M4 4v6h6M4 10a8.5 8.5 0 1 1 1 7')}</button>
          <button type="button" id="chart-fullscreen" aria-label="全屏查看" title="全屏查看">${fullscreenIcon}</button>
          <details class="menu">
            <summary aria-label="下载图表" title="下载图表">${icon('M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5')}</summary>
            <div class="menu-options">
              <button type="button" data-image="png">PNG 图片</button>
              <button type="button" data-image="svg">SVG 矢量图</button>
            </div>
          </details>
        </div>
      </figcaption>
      <div id="plot" role="group" aria-describedby="plot-help"></div>
      <div id="plot-help" hidden>移动或轻触读数，方向键切换端点，缩放后可拖动平移。</div>
      <p id="chart-feedback" role="status" hidden></p>
      <ul id="profile-curve-legend" aria-label="图例，点击可显示或隐藏曲线" hidden></ul>`;

    const host = select('#plot');
    const plot = globalThis.VibrationPlot.create(host);
    const unitButton = select('#switch-level-unit');
    const labels = select('#toggle-labels');
    const fullscreen = select('#chart-fullscreen');
    const legend = select('#profile-curve-legend');
    const feedback = select('#chart-feedback');
    const hidden = new Set();
    let series = [];
    let unit;

    function legendItem(item) {
      const entry = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.series = item.id;
      button.style.setProperty('--curve-color', item.color);
      if (item.active) button.setAttribute('aria-current', 'true');
      const visible = !hidden.has(item.id);
      button.setAttribute('aria-pressed', String(visible));
      button.title = `${visible ? '隐藏' : '显示'}「${item.name}」`;
      button.disabled = !item.segments;
      const eye = visible ? 'M2 12Q12-3 22 12 12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0' : 'M3 3l18 18M3 9l-1 3q4 7 11 7m-3-14q7-2 12 7l-2 3';
      button.innerHTML = `<span class="curve-sample"></span><span class="curve-label"></span><span class="legend-value"></span>${icon(eye)}`;
      const sample = button.querySelector('.curve-sample');
      if (item.dash.length) sample.style.borderTopStyle = item.dash[0] <= 2 ? 'dotted' : 'dashed';
      button.querySelector('.curve-label').textContent = item.name;
      button.querySelector('.legend-value').textContent = item.resultText;
      entry.append(button);
      return entry;
    }

    function describe(visible, message) {
      let yTitle = '冲击量级 (g)';
      if (isPsd) yTitle = `PSD (${unit})`;
      if (isSine) yTitle = unit === 'mm' ? '位移峰值 (mm)' : '加速度峰值 (g)';
      const description = visible.map((item) => `${item.name}，${item.context}，${item.resultText}`).join('。');
      host.setAttribute('aria-label', `${title}，频率对数轴，${yTitle}。${description || message || '等待录入频段'}`);
      return yTitle;
    }

    function draw() {
      const visible = series.filter((item) => item.segments && !hidden.has(item.id));
      const active = series.find((item) => item.active);
      const message = series.some((item) => item.segments) ? '曲线已隐藏，点击图例显示' : active.message;
      const yTitle = describe(visible, message);
      const preview = visible.some((item) => item.preview);
      plot.update({
        kind: isPsd ? 'psdProfile' : 'levelProfile', unit, yTitle, title: preview ? `${title}（草稿预览）` : title,
        series: visible, message, showLabels: labels.getAttribute('aria-pressed') === 'true',
      });
      select('#plot-help').hidden = !visible.length;
      for (const control of panel.querySelectorAll('[id^="zoom-"], [data-image], #toggle-labels')) {
        control.disabled = !visible.length;
      }
      feedback.hidden = true;
    }

    function update(curves, levelUnit) {
      series = curves;
      unit = levelUnit;
      if (unitButton) {
        const nextUnit = displayUnits.find((symbol) => symbol !== unit);
        unitButton.textContent = `⇄ 切换为 ${isPsd && nextUnit === displayUnits[1] ? 'SI' : nextUnit}`;
        unitButton.title = `当前显示 ${unit}，切换为 ${nextUnit}`;
        unitButton.setAttribute('aria-label', unitButton.title);
      }
      for (const id of hidden) {
        if (!series.some((item) => item.id === id)) hidden.delete(id);
      }
      legend.hidden = series.length === 1 && !series[0].segments;
      legend.replaceChildren(...series.map(legendItem));
      draw();
    }

    legend.addEventListener('click', ({ target }) => {
      const button = target.closest('[data-series]');
      if (!button) return;
      const id = Number(button.dataset.series);
      if (!hidden.delete(id)) hidden.add(id);
      update(series, unit);
      select(`[data-series="${id}"]`).focus({ preventScroll: true });
    });
    unitButton?.addEventListener('click', onSwitchUnit);
    labels.addEventListener('click', () => {
      labels.setAttribute('aria-pressed', String(labels.getAttribute('aria-pressed') !== 'true'));
      draw();
    });
    select('#zoom-in').addEventListener('click', () => plot.zoom(1.5));
    select('#zoom-out').addEventListener('click', () => plot.zoom(1 / 1.5));
    select('#zoom-reset').addEventListener('click', plot.reset);

    function updateScreen() {
      const expanded = document.fullscreenElement === panel || panel.classList.contains('expanded');
      fullscreen.innerHTML = expanded ? exitIcon : fullscreenIcon;
      fullscreen.title = expanded ? '退出全屏' : '全屏查看';
      fullscreen.setAttribute('aria-label', fullscreen.title);
      plot.resize();
    }

    function openChartDialog() {
      const dialog = document.createElement('dialog');
      dialog.className = 'chart-dialog';
      dialog.setAttribute('aria-label', title);
      panel.before(dialog);
      dialog.append(panel);
      panel.classList.add('expanded');
      dialog.addEventListener('close', () => {
        panel.classList.remove('expanded');
        dialog.replaceWith(panel);
        updateScreen();
        fullscreen.focus({ preventScroll: true });
      }, { once: true });
      dialog.showModal();
      updateScreen();
      fullscreen.focus({ preventScroll: true });
    }

    document.addEventListener('fullscreenchange', updateScreen);
    fullscreen.addEventListener('click', async () => {
      if (document.fullscreenElement === panel) return document.exitFullscreen();
      if (panel.classList.contains('expanded')) return panel.closest('dialog').close();
      try {
        await panel.requestFullscreen();
      } catch {
        openChartDialog();
      }
    });
    for (const button of panel.querySelectorAll('[data-image]')) {
      button.addEventListener('click', async () => {
        try {
          await plot.download(button.dataset.image);
        } catch {
          feedback.textContent = '图表下载失败，请重试或更换图片格式。';
          feedback.hidden = false;
        }
      });
    }

    return {
      update,
      rename(item) {
        const button = select(`[data-series="${item.id}"]`);
        button.querySelector('.curve-label').textContent = item.name;
        button.title = `${hidden.has(item.id) ? '显示' : '隐藏'}「${item.name}」`;
        const visible = series.filter((curve) => curve.segments && !hidden.has(curve.id));
        if (visible.length) describe(visible);
      },
      reset() {
        hidden.clear();
        plot.reset();
      },
    };
  }

  globalThis.VibrationChartPanel = { create };
})();
