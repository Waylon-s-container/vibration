(() => {
  'use strict';

  function displayName(curve) {
    return curve.name.trim() || `曲线 ${curve.id}`;
  }

  function create(container, {
    createData, hasData, onChange, onSelect, onRename, onNameEnter, colorFor, groupLabel, deleteContent,
  }) {
    container.setAttribute('aria-label', groupLabel);
    container.innerHTML = `<div class="profile-curve-tabs"></div>
      <div class="profile-curve-actions">
        <button class="profile-curve-add" id="add-profile-curve" type="button"><span aria-hidden="true">+</span> 新增曲线</button>
        <button class="profile-curve-remove" id="remove-profile-curve" type="button">删除曲线</button>
      </div>`;

    const tabs = container.querySelector('.profile-curve-tabs');
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.id = 'profile-curve-name';
    nameInput.setAttribute('aria-label', '当前曲线名称');
    nameInput.autocomplete = 'off';
    nameInput.spellcheck = false;
    const addButton = container.querySelector('#add-profile-curve');
    const removeButton = container.querySelector('#remove-profile-curve');
    let nextId = 1;
    let active = newCurve();
    let curves = [active];

    function newCurve() {
      const id = nextId++;
      return { id, name: `曲线 ${id}`, data: createData() };
    }

    function curveTab(curve) {
      const current = curve === active;
      const tab = document.createElement(current ? 'label' : 'button');
      tab.className = 'profile-curve-tab';
      tab.dataset.curveId = curve.id;
      tab.style.setProperty('--curve-color', colorFor?.(curve.id) ?? 'currentColor');
      tab.title = displayName(curve);
      const dot = document.createElement('span');
      dot.className = 'profile-curve-dot';
      dot.setAttribute('aria-hidden', 'true');
      tab.append(dot);
      if (current) {
        tab.classList.add('is-active');
        tab.setAttribute('aria-current', 'true');
        tab.append(nameInput);
      } else {
        tab.type = 'button';
        const label = document.createElement('span');
        label.className = 'profile-curve-label';
        label.textContent = displayName(curve);
        tab.append(label);
        tab.addEventListener('click', () => {
          select(curve.id);
          nameInput.focus();
        });
      }
      return tab;
    }

    function renderSelection() {
      tabs.replaceChildren(...curves.map(curveTab));
      nameInput.value = active.name;
      nameInput.placeholder = `曲线 ${active.id}`;
      removeButton.disabled = curves.length === 1;
    }

    function activate(curve, notify) {
      active = curve;
      renderSelection();
      notify();
    }

    function select(id) {
      const curve = curves.find((item) => item.id === Number(id));
      if (curve && curve !== active) activate(curve, onSelect);
    }

    function snapshot() {
      return structuredClone({ curves, activeId: active.id, nextId });
    }

    function restore(state) {
      if (!Array.isArray(state?.curves) || !state.curves.length) throw new RangeError('请至少保留一条曲线。');
      const ids = new Set();
      let firstFreeId = 1;
      const restored = state.curves.map(({ id, name, data }) => {
        if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id) || typeof name !== 'string' || !data) {
          throw new RangeError('曲线编号或名称无效。');
        }
        ids.add(id);
        firstFreeId = Math.max(firstFreeId, id + 1);
        return { id, name, data: createData(data) };
      });
      const activeId = state.activeId ?? restored[0].id;
      const selected = restored.find((curve) => curve.id === activeId);
      const next = state.nextId ?? firstFreeId;
      if (!selected || !Number.isSafeInteger(next) || next < firstFreeId || next >= Number.MAX_SAFE_INTEGER) {
        throw new RangeError('曲线编号无效。');
      }
      nextId = next;
      curves = restored;
      active = selected;
      renderSelection();
    }

    nameInput.addEventListener('input', () => {
      if (active.name === nameInput.value) return;
      active.name = nameInput.value;
      nameInput.parentElement.title = displayName(active);
      onRename?.();
    });
    nameInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      onNameEnter();
    });
    tabs.addEventListener('keydown', (event) => {
      if (event.isComposing || (event.target === nameInput && !event.altKey)) return;
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const index = curves.findIndex((curve) => curve.id === Number(event.target.dataset.curveId ?? active.id));
      select(curves[(index + step + curves.length) % curves.length].id);
      nameInput.focus();
    });

    addButton.addEventListener('click', () => {
      const curve = newCurve();
      curves.push(curve);
      activate(curve, onChange);
      nameInput.focus();
      nameInput.select();
    });

    removeButton.addEventListener('click', () => {
      if (curves.length === 1) return;
      if (hasData(active.data) && !window.confirm(`删除「${displayName(active)}」及其${deleteContent}？`)) return;
      const index = curves.indexOf(active);
      curves.splice(index, 1);
      activate(curves[Math.min(index, curves.length - 1)], onChange);
      nameInput.focus();
    });

    renderSelection();
    return { get curves() { return curves; }, get active() { return active; }, select, snapshot, restore };
  }

  globalThis.VibrationCurveEditor = { create, displayName };
})();
