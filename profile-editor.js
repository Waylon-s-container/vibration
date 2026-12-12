(() => {
  'use strict';

  function numberInput(id, label, unit) {
    return `<input type="text" id="${id}" data-label="${label}" data-range="positive"
      inputmode="decimal" autocomplete="off" spellcheck="false" aria-describedby="${unit}">`;
  }

  function entryMarkup({ units, initialUnit, heading }) {
    const unitOptions = Object.entries(units).map(([unit, { name }]) => `<option value="${unit}">${name}</option>`).join('');
    const endLevel = Object.values(units).some(({ endLabel }) => endLabel)
      ? `<div class="field profile-end-level" hidden>
          <label for="profile-end-value" id="profile-end-value-label"></label>
          <div class="number-control">
            ${numberInput('profile-end-value', '', 'profile-end-value-unit')}
            <span class="unit-suffix" id="profile-end-value-unit"></span>
          </div>
        </div>`
      : '';
    const firstUnit = units[initialUnit];
    return `<div class="profile-entry" role="group" aria-label="频段录入">
      <div class="profile-entry-main">
        <div class="field profile-frequency">
          <div class="profile-frequency-labels"><label for="profile-start">起始频率</label><label for="profile-end">终止频率</label></div>
          <div class="number-control">
            ${numberInput('profile-start', '起始频率', 'profile-frequency-unit')}
            <span class="profile-frequency-divider" aria-hidden="true">–</span>
            ${numberInput('profile-end', '终止频率', 'profile-frequency-unit')}
            <span class="unit-suffix" id="profile-frequency-unit">Hz</span>
          </div>
        </div>
        <div class="field profile-level">
          <label for="profile-value" id="profile-value-label">${firstUnit.label}</label>
          <div class="number-control">
            ${numberInput('profile-value', firstUnit.label, 'profile-value-unit')}
            <select id="profile-unit" aria-label="频段量级单位">${unitOptions}</select>
          </div>
          <span class="visually-hidden" id="profile-value-unit">${firstUnit.name}</span>
        </div>
        ${endLevel}
        <div class="profile-entry-actions">
          <button class="profile-add" id="add-profile-row" type="submit">添加频段</button>
          <button class="profile-cancel" type="button" hidden>取消</button>
        </div>
      </div>
      <p class="profile-feedback" id="profile-feedback" role="status" hidden></p>
    </div>
    <table class="profile-table" id="profile-rows">
      <caption class="visually-hidden">频段列表</caption>
      <thead><tr><th scope="col">起始频率 (Hz)</th><th scope="col">终止频率 (Hz)</th><th scope="col">${heading}</th><th scope="col">操作</th></tr></thead>
      <tbody></tbody>
    </table>`;
  }

  function bandMarkup(band, index, units, editing, format) {
    const { startFrequency, endFrequency, value, endValue, unit } = band;
    const level = units[unit];
    const amount = level.endLabel ? `${format(value)} → ${format(endValue)}` : format(value);
    const exact = level.endLabel ? `${value} → ${endValue}` : value;
    const range = `${startFrequency} 至 ${endFrequency} Hz 频段`;
    return `<tr data-profile-row="${index}"${editing ? ' data-editing' : ''}>
      <td>${startFrequency}</td><td>${endFrequency}</td>
      <td class="profile-row-value" title="${exact} ${level.symbol ?? level.name}">${amount} <span class="profile-value-unit">${level.symbol ?? level.name}</span></td>
      <td class="profile-table-actions"><div class="profile-actions">
        <button class="profile-edit" type="button" data-edit-row="${index}" aria-label="编辑 ${range}">编辑</button>
        <button class="profile-remove" type="button" data-remove-row="${index}" aria-label="删除 ${range}">删除</button>
      </div></td>
    </tr>`;
  }

  function create(container, curveContainer, {
    input, readNumber, validateBands, onChange, onSelect, onRename, onDraft, colorFor, format = String,
  }) {
    const { units, initialUnit, curveLabel } = input;
    container.innerHTML = entryMarkup(input);
    const select = (selector) => container.querySelector(selector);
    const controls = {
      startFrequency: select('#profile-start'), endFrequency: select('#profile-end'),
      value: select('#profile-value'), unit: select('#profile-unit'),
    };
    const endLevel = select('.profile-end-level');
    if (endLevel) controls.endValue = select('#profile-end-value');
    const tableBody = select('#profile-rows tbody');
    const editor = globalThis.VibrationCurveEditor.create(curveContainer, {
      groupLabel: curveLabel,
      createData,
      hasData: ({ bands, draft }) => bands.length || Object.keys(controls).some((key) => key !== 'unit' && draft[key].trim()),
      deleteContent: '频段和草稿',
      colorFor,
      onSelect: () => selectCurve(onSelect),
      onChange: () => selectCurve(onChange),
      onRename,
      onNameEnter: () => controls.startFrequency.focus(),
    });
    let activeCurve = editor.active.data;
    let entryError;

    function draftFrom(values) {
      if (typeof values.unit !== 'string' || !Object.hasOwn(units, values.unit)) {
        throw new RangeError('频段单位无效。');
      }
      return Object.fromEntries(Object.keys(controls).map((key) => {
        const value = values[key] ?? '';
        if (typeof value !== 'string' && !Number.isFinite(value)) throw new RangeError('频段草稿无效。');
        return [key, String(value)];
      }));
    }

    function nextDraft(band, bands) {
      if (!band) return draftFrom({ unit: initialUnit });
      const { unit, endFrequency } = band;
      let nextUnit = unit;
      if (bands.length === 1) nextUnit = units[unit].nextAfterFirst ?? unit;
      else if (input.nextUnit && band === bands.at(-1)) nextUnit = input.nextUnit(band, bands.at(-2));
      return draftFrom({ unit: nextUnit, startFrequency: endFrequency });
    }

    function byFrequency(first, second) {
      return first.startFrequency - second.startFrequency;
    }

    function restoreBand({ startFrequency, endFrequency, value, unit, endValue }) {
      if (typeof unit !== 'string' || !Object.hasOwn(units, unit)) throw new RangeError('频段单位无效。');
      if (!Number.isFinite(startFrequency) || startFrequency <= 0 ||
          !Number.isFinite(endFrequency) || endFrequency <= startFrequency) {
        throw new RangeError('频段起止频率无效。');
      }
      const { range = 'positive', endLabel } = units[unit];
      if (!Number.isFinite(value) || (range === 'positive' && value <= 0) || (range === 'nonnegative' && value < 0)) {
        throw new RangeError('频段量级或斜率无效。');
      }
      const band = { startFrequency, endFrequency, value, unit };
      if (endLabel || endValue !== undefined) {
        if (!Number.isFinite(endValue) || endValue <= 0) throw new RangeError('频段终点量级无效。');
        if (endLabel) band.endValue = endValue;
      }
      return band;
    }

    function createData({ bands, draft, editingIndex = null, addDraft, suggestedStartFrequency } = { bands: [] }) {
      if (!Array.isArray(bands)) throw new RangeError('频段列表无效。');
      const saved = bands.map(restoreBand);
      if (editingIndex !== null && (!Number.isInteger(editingIndex) || !saved[editingIndex])) {
        throw new RangeError('编辑中的频段无效。');
      }
      const edited = saved[editingIndex];
      if (!draft) saved.sort(byFrequency);
      if (saved.some((band, index) => index > 0 && band.startFrequency < saved[index - 1].endFrequency)) {
        throw new RangeError('频段顺序错误或存在重叠。');
      }
      const next = nextDraft(saved.at(-1), saved);
      const data = { bands: saved, editingIndex: edited ? saved.indexOf(edited) : null, draft: draftFrom(draft ?? edited ?? next) };
      if (editingIndex !== null) data.addDraft = addDraft ? draftFrom(addDraft) : next;
      if (suggestedStartFrequency != null) {
        if (suggestedStartFrequency !== (data.addDraft ?? data.draft).startFrequency ||
            !saved.some((band) => String(band.endFrequency) === suggestedStartFrequency)) {
          throw new RangeError('建议起始频率无效。');
        }
        data.suggestedStartFrequency = suggestedStartFrequency;
      } else if (!draft && next.startFrequency) {
        data.suggestedStartFrequency = next.startFrequency;
      }
      return data;
    }

    function clearEntryError() {
      if (!entryError) return;
      const { input, description } = entryError;
      input.removeAttribute('aria-invalid');
      input.setAttribute('aria-describedby', description);
      const feedback = select('#profile-feedback');
      feedback.hidden = true;
      feedback.textContent = '';
      entryError = undefined;
    }

    function reportEntryError({ input, message }) {
      clearEntryError();
      const feedback = select('#profile-feedback');
      const description = input.getAttribute('aria-describedby');
      entryError = { input, description };
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', `${description} ${feedback.id}`);
      feedback.textContent = message;
      feedback.hidden = false;
      input.focus();
    }

    function updateEntry() {
      const { unit, value } = controls;
      const level = units[unit.value];
      const symbol = level.symbol ?? level.name;
      select('#profile-value-label').textContent = level.label;
      select('#profile-value-unit').textContent = symbol;
      value.dataset.label = level.label;
      value.dataset.range = level.range ?? 'positive';
      value.inputMode = level.range === 'signed' ? 'text' : 'decimal';
      if (endLevel) {
        endLevel.hidden = !level.endLabel;
        if (level.endLabel) {
          select('#profile-end-value-label').textContent = level.endLabel;
          select('#profile-end-value-unit').textContent = symbol;
          controls.endValue.dataset.label = level.endLabel;
        }
      }

      const editing = activeCurve.editingIndex !== null;
      select('#add-profile-row').textContent = editing ? '保存修改' : '添加频段';
      select('.profile-cancel').hidden = !editing;
    }

    function writeEntry() {
      for (const [key, control] of Object.entries(controls)) {
        control.value = activeCurve.draft[key];
      }
      clearEntryError();
      updateEntry();
    }

    function updateDraft(target) {
      if (target === controls.startFrequency && activeCurve.editingIndex === null) {
        delete activeCurve.suggestedStartFrequency;
      }
      activeCurve.draft = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
      clearEntryError();
      if (target === controls.unit) updateEntry();
      onDraft?.();
    }

    function renderRows() {
      const { bands, editingIndex } = activeCurve;
      tableBody.innerHTML = bands.length
        ? bands.map((band, index) => bandMarkup(band, index, units, index === editingIndex, format)).join('')
        : '<tr><td class="profile-empty" colspan="4">请添加第一个频段。</td></tr>';
    }

    function renderActiveCurve() {
      writeEntry();
      renderRows();
    }

    function selectCurve(notify) {
      activeCurve = editor.active.data;
      renderActiveCurve();
      notify();
    }

    function restore(state) {
      editor.restore(state);
      activeCurve = editor.active.data;
      renderActiveCurve();
    }

    function showError(index) {
      tableBody.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
      if (Number.isInteger(index)) {
        select(`[data-profile-row="${index}"]`)?.setAttribute('aria-invalid', 'true');
      }
    }

    function finishEditing() {
      activeCurve.editingIndex = null;
      activeCurve.draft = activeCurve.addDraft;
      delete activeCurve.addDraft;
    }

    function refreshSuggestion(previous, replacement) {
      const { addDraft, draft, suggestedStartFrequency } = activeCurve;
      if (String(previous.endFrequency) !== suggestedStartFrequency) return;
      const next = addDraft ?? draft;
      next.startFrequency = String(replacement?.endFrequency ?? '');
      if (replacement) {
        activeCurve.suggestedStartFrequency = next.startFrequency;
      } else {
        delete activeCurve.suggestedStartFrequency;
        if (!next.endFrequency && !next.value && !next.endValue) next.unit = initialUnit;
      }
    }

    function fieldNames(unit) {
      const fields = ['startFrequency', 'endFrequency', 'value'];
      if (units[unit].endLabel) fields.push('endValue');
      return fields;
    }

    function hasChanges({ bands, draft, editingIndex, suggestedStartFrequency } = activeCurve) {
      const fields = fieldNames(draft.unit);
      if (editingIndex !== null) {
        const band = bands[editingIndex];
        return draft.unit !== band.unit || fields.some((key) => draft[key] !== String(band[key]));
      }
      return fields.some((key) => draft[key].trim() &&
        (key !== 'startFrequency' || draft.startFrequency !== suggestedStartFrequency));
    }

    function hasChangesFor(data) {
      return hasChanges(data) || Boolean(data.addDraft && hasChanges({
        ...data, editingIndex: null, draft: data.addDraft,
      }));
    }

    function hasDrafts() {
      return editor.curves.some(({ data }) => hasChangesFor(data));
    }

    function validateEntry() {
      const { bands, editingIndex } = activeCurve;
      const unit = controls.unit.value;
      const band = { unit };
      for (const key of fieldNames(unit)) {
        const { number, missing, error } = readNumber(controls[key]);
        if (missing || error) return { error: missing ?? error };
        band[key] = number;
      }
      if (band.endFrequency <= band.startFrequency) {
        return { error: { input: controls.endFrequency, message: '终止频率必须大于起始频率。' } };
      }
      const overlap = bands.some(({ startFrequency, endFrequency }, index) =>
        index !== editingIndex && band.startFrequency < endFrequency && band.endFrequency > startFrequency);
      if (overlap) {
        return { error: { input: controls.startFrequency, message: '该频段与已添加频段重叠。' } };
      }
      const updated = bands.slice();
      updated[editingIndex ?? updated.length] = band;
      updated.sort(byFrequency);
      return { bands: updated, band };
    }

    function preview() {
      if (!hasChanges()) return null;
      const { bands, error } = validateEntry();
      return error ? { error } : { bands };
    }

    function commit() {
      const editing = activeCurve.editingIndex !== null;
      if (editing && !hasChanges()) {
        cancelEditing();
        return true;
      }
      const { bands, band, error } = validateEntry();
      if (error) {
        reportEntryError(error);
        return false;
      }
      const calculationError = validateBands?.(bands);
      if (calculationError) {
        const input = controls[calculationError.field] ?? controls.value;
        reportEntryError({ input, message: calculationError.message });
        return false;
      }
      const previous = activeCurve.bands[activeCurve.editingIndex];
      activeCurve.bands = bands;
      if (editing) {
        finishEditing();
        refreshSuggestion(previous, band);
      } else {
        activeCurve.draft = nextDraft(band, bands);
        activeCurve.suggestedStartFrequency = activeCurve.draft.startFrequency;
      }
      renderActiveCurve();
      onChange();
      const focusTarget = editing ? select(`[data-edit-row="${bands.indexOf(band)}"]`) : controls.startFrequency;
      focusTarget.focus();
      return true;
    }

    function beginEditing(index) {
      const { bands, editingIndex } = activeCurve;
      if (editingIndex === index) {
        controls.startFrequency.focus();
        return;
      }
      if (editingIndex !== null && hasChanges() && !window.confirm('放弃当前频段尚未保存的修改，编辑其他频段？')) {
        controls.startFrequency.focus();
        return;
      }
      if (editingIndex === null) activeCurve.addDraft = activeCurve.draft;
      activeCurve.editingIndex = index;
      activeCurve.draft = draftFrom(bands[index]);
      renderActiveCurve();
      onDraft?.();
      controls.startFrequency.focus();
    }

    function cancelEditing() {
      const index = activeCurve.editingIndex;
      finishEditing();
      renderActiveCurve();
      onDraft?.();
      select(`[data-edit-row="${index}"]`).focus();
    }

    function removeBand(button) {
      const { bands, editingIndex } = activeCurve;
      const index = Number(button.dataset.removeRow);
      const [removed] = bands.splice(index, 1);
      if (editingIndex === index) finishEditing();
      else if (editingIndex !== null && editingIndex > index) activeCurve.editingIndex -= 1;
      refreshSuggestion(removed, bands.at(-1));
      renderActiveCurve();
      onChange();
      const nextIndex = Math.min(index, bands.length - 1);
      (select(`[data-remove-row="${nextIndex}"]`) ?? controls.startFrequency).focus();
    }

    container.addEventListener('input', ({ target }) => {
      if (target.matches('.profile-entry input')) updateDraft(target);
    });
    container.addEventListener('change', ({ target }) => {
      if (target === controls.unit) updateDraft(target);
    });
    container.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      if (event.target.matches('.profile-entry input')) {
        event.preventDefault();
        if (!event.repeat) commit();
      }
    });
    container.addEventListener('click', ({ target }) => {
      const button = target.closest('button');
      if (!button) return;
      if (button.classList.contains('profile-cancel')) cancelEditing();
      else if (button.hasAttribute('data-edit-row')) beginEditing(Number(button.dataset.editRow));
      else if (button.hasAttribute('data-remove-row')) removeBand(button);
    });

    renderActiveCurve();
    return { editor, startInput: controls.startFrequency, showError, preview, hasDrafts, hasChangesFor, commit, snapshot: editor.snapshot, restore };
  }

  globalThis.VibrationProfileEditor = { create };
})();
