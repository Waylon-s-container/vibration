(() => {
  'use strict';

  const historyLimit = 30;

  function activeCurve(state) {
    return state.curves.find(({ id }) => id === state.activeId);
  }

  function retainSuggestions(state, previous) {
    if (!previous) return;
    const origins = new Map(previous.curves.map(({ id, data }) => [id, data.suggestedStartFrequency ?? data.priorSuggestion]));
    for (const { id, data } of state.curves) {
      const origin = origins.get(id);
      if (!data.suggestedStartFrequency && origin && data.bands.some((band) => String(band.endFrequency) === origin)) {
        data.priorSuggestion = origin;
      } else {
        delete data.priorSuggestion;
      }
    }
  }

  function clearSubmittedDraft(previous, updated) {
    if (updated.bands.length > previous.bands.length) {
      if (previous.priorSuggestion) {
        previous.suggestedStartFrequency = previous.priorSuggestion;
        delete previous.priorSuggestion;
      }
      previous.draft = {
        unit: previous.draft.unit, startFrequency: previous.suggestedStartFrequency ?? '', endFrequency: '', value: '',
      };
    } else if (updated.bands.length === previous.bands.length && previous.editingIndex !== null) {
      previous.draft = previous.addDraft;
      previous.editingIndex = null;
      delete previous.addDraft;
    }
  }

  function create(mode, profile, { confirmDiscard = () => true } = {}) {
    const key = `vibration:workspace:v1:${mode}`;
    const past = [];
    const future = [];
    let renameStart;
    let restored;
    let status = '自动保存已开启';
    let failed = false;
    let conflicted = false;
    let lastSaved = null;

    try {
      lastSaved = globalThis.localStorage.getItem(key);
      if (lastSaved !== null) {
        const state = JSON.parse(lastSaved);
        profile.restore(state);
        restored = state;
        status = '已恢复本地数据';
      }
    } catch (error) {
      failed = true;
      status = error.name === 'SecurityError' ? '浏览器已禁用本地存储' : '本地数据恢复失败';
    }
    let current = profile.snapshot();
    retainSuggestions(current, restored);

    function persist(overwrite = false) {
      try {
        const storage = globalThis.localStorage;
        const text = JSON.stringify(current);
        if (!overwrite && (storage.getItem(key) !== lastSaved || conflicted)) {
          conflicted = true;
          failed = true;
          status = '其他页面已更新，修改仅保留在本页';
          return false;
        }
        storage.setItem(key, text);
        lastSaved = text;
        conflicted = false;
        failed = false;
        status = '已自动保存';
        return true;
      } catch (error) {
        failed = true;
        if (error.name === 'QuotaExceededError') status = '本地存储空间不足';
        else if (error.name === 'SecurityError') status = '浏览器已禁用本地存储';
        else status = '本地保存失败';
        return false;
      }
    }

    function save(state = profile.snapshot(), previous = current) {
      retainSuggestions(state, previous);
      current = state;
      persist();
    }

    function changedDrafts(state) {
      const drafts = new Map();
      for (const { id, data } of state.curves) {
        if (!data.draft || !profile.hasChangesFor(data)) continue;
        const edited = data.editingIndex !== null && profile.hasChangesFor({ ...data, addDraft: undefined });
        const row = edited ? [data.editingIndex, data.draft] : null;
        drafts.set(id, JSON.stringify([data.addDraft ?? data.draft, row]));
      }
      return drafts;
    }

    function remember(state, kind, next) {
      past.push({ state, kind, returnId: next.activeId, drafts: changedDrafts(next) });
      if (past.length > historyLimit) past.shift();
      future.length = 0;
    }

    function rename() {
      renameStart ??= current;
      save();
      if (activeCurve(renameStart).name === activeCurve(current).name) renameStart = null;
    }

    function endRename() {
      if (!renameStart) return;
      remember(renameStart, 'curves', current);
      renameStart = null;
    }

    function saveDraft() {
      endRename();
      save();
    }

    function change() {
      endRename();
      const next = profile.snapshot();
      const changedBands = current.activeId === next.activeId;
      if (changedBands) clearSubmittedDraft(activeCurve(current).data, activeCurve(next).data);
      remember(current, changedBands ? 'bands' : 'curves', next);
      save(next);
    }

    function replace(curves) {
      const imported = curves.map(({ name, bands }, index) => ({ id: index + 1, name, data: { bands } }));
      profile.restore({ curves: imported, activeId: 1, nextId: imported.length + 1 });
      endRename();
      const next = profile.snapshot();
      remember(current, 'replace', next);
      save(next, null);
    }

    function step(from, to) {
      endRename();
      if (!from.length) return false;
      const { state, kind, returnId, drafts } = from.at(-1);
      const latest = new Map(current.curves.map(({ id, data }) => [id, data]));
      const curves = state.curves.map((curve) => {
        if (kind === 'replace' || (kind === 'bands' && curve.id === state.activeId)) return curve;
        return { ...curve, data: latest.get(curve.id) ?? curve.data };
      });
      const target = { ...state, curves };
      const targetDrafts = changedDrafts(target);
      for (const [id, draft] of changedDrafts(current)) {
        if (draft === drafts.get(id) || draft === targetDrafts.get(id)) continue;
        if (!confirmDiscard()) return false;
        break;
      }
      profile.restore(target);
      from.pop();
      to.push({ state: { ...current, activeId: returnId }, kind, returnId: state.activeId, drafts: targetDrafts });
      save(profile.snapshot(), target);
      return true;
    }

    return {
      change, rename, endRename, select: saveDraft, draft: saveDraft, replace,
      undo: () => step(past, future), redo: () => step(future, past),
      resolveConflict: () => conflicted && persist(true),
      get canUndo() { return Boolean(renameStart || past.length); },
      get canRedo() { return !renameStart && future.length > 0; },
      get status() { return status; },
      get failed() { return failed; },
      get conflicted() { return conflicted; },
    };
  }

  globalThis.VibrationWorkspace = { create };
})();
