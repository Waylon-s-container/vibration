(() => {
  'use strict';

  const colors = { grid: '#24464e', axis: '#476870', trace: '#62e4c4', marker: '#d7fff1' };

  function drawPreview(canvas) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.scale(canvas.width / width, canvas.height / height);
    const compact = width < 180;
    const mode = canvas.dataset.wave;
    const left = width * (compact ? 0.12 : 0.095);
    const right = width - left * 0.8;
    const center = height * 0.5;
    const amplitude = Math.min(height * 0.29, width * 0.24);
    const top = center - amplitude;
    const bottom = center + amplitude;
    const span = right - left;

    function stroke(points, color, thickness = 1) {
      context.beginPath();
      for (const [x, y] of points) context.lineTo(x, y);
      context.strokeStyle = color;
      context.lineWidth = thickness;
      context.stroke();
    }

    const columns = compact ? 5 : 10;
    const rows = compact ? 6 : 8;
    for (let index = 1; index < columns; index += 1) {
      const x = Math.round(width * index / columns) + 0.5;
      stroke([[x, 0], [x, height]], colors.grid);
    }
    for (let index = 1; index < rows; index += 1) {
      const y = Math.round(height * index / rows) + 0.5;
      stroke([[0, y], [width, y]], colors.grid);
    }

    context.lineJoin = 'round';
    context.lineCap = 'round';
    const thickness = compact ? 1.9 : 2.5;
    if (mode === 'sine') {
      stroke([[0, center], [width, center]], colors.axis);
      const periods = compact ? 1.5 : 2.5;
      const samples = Math.ceil(span);
      const wave = Array.from({ length: samples + 1 }, (_, index) => {
        const position = index / samples;
        return [left + span * position, center - amplitude * Math.sin(2 * Math.PI * periods * position)];
      });
      stroke(wave, colors.trace, thickness);
      return;
    }

    const points = mode === 'random'
      ? [[left, bottom], [left + span * 0.24, top], [left + span * 0.68, top], [right, bottom - amplitude * 0.25]]
      : [[left, bottom], [left + span * 0.6, top], [right, top]];
    context.setLineDash([3, 4]);
    for (const [x, y] of points.slice(1, -1)) stroke([[x, y], [x, bottom]], colors.axis);
    context.setLineDash([]);
    if (mode === 'random') {
      let seed = 121;
      const measured = [];
      for (let index = 1; index < points.length; index += 1) {
        const [fromX, fromY] = points[index - 1];
        const [toX, toY] = points[index];
        const samples = Math.ceil((toX - fromX) / 1.25);
        for (let sample = 0; sample < samples; sample += 1) {
          const fraction = sample / samples;
          seed = (seed * 16807) % 2147483647;
          const jitter = (seed / 2147483647 - 0.5) * amplitude * 0.58;
          measured.push([fromX + (toX - fromX) * fraction, fromY + (toY - fromY) * fraction + jitter]);
        }
      }
      stroke(measured, '#367d75', 1.25);
    }
    stroke(points, colors.trace, thickness);
    for (const [x, y] of points) {
      context.beginPath();
      context.arc(x, y, compact ? 2.3 : 3.6, 0, 2 * Math.PI);
      context.fillStyle = colors.marker;
      context.fill();
    }
  }

  const previews = document.querySelectorAll('.tool-preview canvas');
  if (window.ResizeObserver) {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) drawPreview(target);
    });
    for (const preview of previews) observer.observe(preview);
  } else {
    previews.forEach(drawPreview);
    window.addEventListener('resize', () => previews.forEach(drawPreview));
  }
})();
