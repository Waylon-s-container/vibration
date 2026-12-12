const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function browser() {
  const records = new Map();
  const context = vm.createContext({
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../workspace.js'), 'utf8'), context);
  return { context, records, create: context.VibrationWorkspace.create };
}

function curve(id) {
  const draft = { startFrequency: '', endFrequency: '', value: '', unit: 'g' };
  return { id, name: `曲线 ${id}`, data: { bands: [], editingIndex: null, draft } };
}

function editor() {
  return {
    state: { curves: [curve(1)], activeId: 1, nextId: 2 },
    snapshot() { return structuredClone(this.state); },
    hasChangesFor({ draft, addDraft, editingIndex, bands }) {
      const pending = addDraft ?? draft;
      const editing = bands[editingIndex];
      return Boolean((editing && String(editing.value) !== draft.value) ||
        (!editing && (draft?.endFrequency || draft?.value)) || (addDraft && (pending.endFrequency || pending.value)));
    },
    restore(state) {
      if (!state.curves?.length) throw new RangeError('缺少曲线');
      this.state = structuredClone(state);
    },
    get active() { return this.state.curves.find(({ id }) => id === this.state.activeId); },
  };
}

const band = { startFrequency: 10, endFrequency: 20, value: 3, unit: 'g' };

test('restores partial drafts and the selected curve only in the originating tool', () => {
  const { create } = browser();
  const profile = editor();
  const workspace = create('sine', profile);
  profile.state = { curves: [curve(1), curve(2)], activeId: 2, nextId: 3 };
  workspace.change();
  profile.active.data.draft.value = '1e-';
  workspace.draft();
  profile.state.activeId = 1;
  workspace.select();
  const reopened = editor();
  const restored = create('sine', reopened);
  assert.deepEqual(reopened.state, profile.state);
  assert.equal(restored.failed, false);
  assert.equal(restored.canUndo, false);
  const other = editor();
  create('shock', other);
  assert.deepEqual(other.state, editor().state);
});

test('undoing submitted additions and edits restores saved values without previewing the submission again', () => {
  const { create } = browser();
  const profile = editor();
  const workspace = create('sine', profile);
  const blank = profile.snapshot();
  const data = profile.active.data;
  data.draft = { startFrequency: '10', endFrequency: '20', value: '3', unit: 'g' };
  workspace.draft();
  assert.equal(workspace.canUndo, false);
  data.bands.push({ ...band });
  data.suggestedStartFrequency = '20';
  data.draft = { startFrequency: '20', endFrequency: '', value: '', unit: 'g' };
  workspace.change();
  const first = profile.snapshot();
  data.editingIndex = 0;
  data.addDraft = data.draft;
  data.draft = { startFrequency: '10', endFrequency: '20', value: '7', unit: 'g' };
  workspace.draft();
  data.bands[0].value = 7;
  data.editingIndex = null;
  data.draft = data.addDraft;
  delete data.addDraft;
  workspace.change();
  assert.equal(workspace.undo(), true);
  assert.deepEqual(profile.state, first);
  assert.equal(workspace.undo(), true);
  assert.deepEqual(profile.state, blank);
  assert.equal(workspace.undo(), false);
  const reopened = editor();
  create('sine', reopened);
  assert.deepEqual(reopened.state, blank);
  assert.equal(workspace.redo(), true);
  assert.deepEqual(profile.state, first);
  assert.equal(workspace.redo(), true);
  assert.equal(profile.active.data.bands[0].value, 7);
  assert.equal(workspace.redo(), false);
});

test('undoing deletion brings back the removed edit and keeps the surviving curve’s newer draft', () => {
  const { create } = browser();
  const profile = editor();
  profile.state = { curves: [curve(1), curve(2)], activeId: 1, nextId: 3 };
  const workspace = create('shock', profile);
  profile.active.data.draft.value = '6';
  workspace.draft();
  profile.state.activeId = 2;
  workspace.select();
  profile.active.data.draft.endFrequency = '120';
  workspace.draft();
  profile.state.curves.pop();
  profile.state.activeId = 1;
  workspace.change();
  profile.active.data.draft.value = '8';
  workspace.draft();
  workspace.undo();
  assert.equal(profile.state.activeId, 2);
  assert.equal(profile.active.data.draft.endFrequency, '120');
  assert.equal(profile.state.curves[0].data.draft.value, '8');
  assert.equal(workspace.canUndo, false);
  workspace.redo();
  assert.equal(profile.active.data.draft.value, '8');
  assert.equal(profile.state.curves.length, 1);
});

test('undoing a manually offset addition restores the prior suggestion even after a reload and out-of-order entry', () => {
  const { create } = browser();
  const profile = editor();
  const data = profile.active.data;
  data.bands = [{ ...band }, { ...band, startFrequency: 100, endFrequency: 200 }];
  data.suggestedStartFrequency = '20';
  data.draft.startFrequency = '20';
  const workspace = create('sine', profile);
  delete data.suggestedStartFrequency;
  data.draft = { startFrequency: '30', endFrequency: '40', value: '5', unit: 'g' };
  workspace.draft();
  const reopened = editor();
  const restored = create('sine', reopened);
  const current = reopened.active.data;
  assert.equal(current.draft.startFrequency, '30');
  assert.equal(current.suggestedStartFrequency, undefined);
  current.bands.splice(1, 0, { ...band, startFrequency: 30, endFrequency: 40, value: 5 });
  current.suggestedStartFrequency = '40';
  current.draft = { startFrequency: '40', endFrequency: '', value: '', unit: 'g' };
  restored.change();
  restored.undo();
  assert.equal(reopened.active.data.draft.startFrequency, '20');
  assert.equal(reopened.active.data.suggestedStartFrequency, '20');
  assert.equal(reopened.active.data.draft.value, '');
  restored.redo();
  assert.equal(reopened.active.data.draft.startFrequency, '40');
});

test('one rename session produces one undo step, keeping drafts and clearing redo on a new branch', () => {
  const { create } = browser();
  const profile = editor();
  const workspace = create('sine', profile);
  profile.active.name = '横';
  workspace.rename();
  profile.active.name = '横向';
  workspace.rename();
  assert.equal(workspace.canUndo, true);
  workspace.endRename();
  profile.active.data.draft.value = '4';
  workspace.draft();
  workspace.undo();
  assert.equal(profile.active.name, '曲线 1');
  assert.equal(profile.active.data.draft.value, '4');
  assert.equal(workspace.canUndo, false);
  workspace.redo();
  assert.equal(profile.active.name, '横向');
  workspace.undo();
  profile.active.name = '纵向';
  workspace.rename();
  assert.equal(workspace.canRedo, false);
  workspace.undo();
  assert.equal(profile.active.name, '曲线 1');
});

test('history remains bounded and returning a name to its original value preserves the redo branch', () => {
  const { create } = browser();
  const profile = editor();
  const workspace = create('sine', profile);
  for (let index = 1; index <= 35; index++) {
    profile.active.name = `改名 ${index}`;
    workspace.rename();
    workspace.endRename();
  }
  while (workspace.canUndo) workspace.undo();
  assert.equal(profile.active.name, '改名 5');
  profile.active.name = '临时名字';
  workspace.rename();
  profile.active.name = '改名 5';
  workspace.rename();
  workspace.endRename();
  assert.equal(workspace.canUndo, false);
  assert.equal(workspace.canRedo, true);
  while (workspace.canRedo) workspace.redo();
  assert.equal(profile.active.name, '改名 35');
});

test('undo and redo a saved band on its own curve after switching and typing on another curve', () => {
  const { create } = browser();
  const profile = editor();
  profile.state = { curves: [curve(1), curve(2)], activeId: 1, nextId: 3 };
  const workspace = create('sine', profile);
  profile.active.data.bands.push(band);
  workspace.change();
  profile.state.activeId = 2;
  workspace.select();
  profile.active.data.draft.startFrequency = '35';
  workspace.draft();
  assert.equal(workspace.undo(), true);
  assert.equal(profile.state.activeId, 1);
  assert.deepEqual(profile.active.data.bands, []);
  assert.equal(profile.state.curves[1].data.draft.startFrequency, '35');
  profile.state.activeId = 2;
  workspace.select();
  profile.active.data.draft.endFrequency = '55';
  workspace.draft();
  assert.equal(workspace.redo(), true);
  assert.equal(profile.state.activeId, 1);
  assert.deepEqual(profile.active.data.bands, [band]);
  assert.equal(profile.state.curves[1].data.draft.endFrequency, '55');
});

test('replacement is atomic and undoable even when imported curve ids match existing draft ids', () => {
  const { create } = browser();
  const profile = editor();
  const workspace = create('sine', profile);
  profile.active.data.draft.value = '7.5';
  workspace.draft();
  const original = profile.snapshot();
  assert.throws(() => workspace.replace([]));
  assert.equal(workspace.canUndo, false);
  workspace.replace([{ name: '导入', bands: [band] }, { name: '空', bands: [] }]);
  assert.equal(profile.state.nextId, 3);
  assert.equal(profile.active.name, '导入');
  assert.deepEqual(profile.active.data.bands, [band]);
  const imported = profile.snapshot();
  workspace.undo();
  assert.deepEqual(profile.state, original);
  workspace.redo();
  assert.deepEqual(profile.state, imported);
});

test('corrupt local data, disabled storage and quota failures leave the editor usable', () => {
  const { create, context, records } = browser();
  const profile = editor();
  create('sine', profile).draft();
  const [key] = records.keys();
  for (const invalid of ['{', '{"curves":[]}']) {
    records.set(key, invalid);
    const damaged = create('sine', profile);
    assert.equal(damaged.failed, true);
    assert.match(damaged.status, /恢复|无效/);
    assert.equal(records.get(key), invalid);
  }
  const storage = context.localStorage;
  records.clear();
  Object.defineProperty(context, 'localStorage', { configurable: true, get() { throw new Error('disabled'); } });
  const workspace = create('sine', profile);
  assert.equal(workspace.failed, true);
  profile.active.name = '测试';
  workspace.rename();
  workspace.undo();
  assert.equal(profile.active.name, '曲线 1');
  assert.equal(workspace.failed, true);
  const setItem = storage.setItem;
  storage.setItem = () => { throw Object.assign(new Error(), { name: 'QuotaExceededError' }); };
  Object.defineProperty(context, 'localStorage', { value: storage });
  workspace.redo();
  assert.match(workspace.status, /空间/);
  storage.setItem = setItem;
  workspace.draft();
  assert.equal(workspace.failed, false);
  assert.match(workspace.status, /已.*保存/);
});

test('stale tabs keep their changes in memory until an explicit overwrite, including after a failed overwrite', () => {
  const { create, context, records } = browser();
  const first = editor();
  const second = editor();
  const one = create('sine', first);
  const two = create('sine', second);
  first.active.name = '最新';
  one.rename();
  const [[key, saved]] = records;
  second.active.name = '本页';
  two.rename();
  assert.equal(two.conflicted, true);
  assert.equal(two.failed, true);
  assert.match(two.status, /其他页|其他标签/);
  second.active.data.draft.value = '6';
  two.draft();
  two.undo();
  two.redo();
  assert.equal(records.get(key), saved);
  assert.equal(second.active.name, '本页');
  assert.equal(second.active.data.draft.value, '6');
  const write = context.localStorage.setItem;
  context.localStorage.setItem = () => { throw Object.assign(new Error(), { name: 'QuotaExceededError' }); };
  assert.equal(two.resolveConflict(), false);
  assert.equal(two.conflicted, true);
  assert.match(two.status, /空间/);
  assert.equal(records.get(key), saved);
  context.localStorage.setItem = write;
  assert.equal(two.resolveConflict(), true);
  assert.equal(two.conflicted, false);
  assert.equal(two.failed, false);
  assert.deepEqual(JSON.parse(records.get(key)), second.state);
  first.active.name = '新一步';
  one.rename();
  assert.equal(one.conflicted, true);
  assert.deepEqual(JSON.parse(records.get(key)), second.state);
});

test('a removed stored record counts as a concurrent change, an inaccessible one reports a storage error', () => {
  const { create, context, records } = browser();
  const profile = editor();
  const workspace = create('shock', profile);
  workspace.draft();
  const read = context.localStorage.getItem;
  context.localStorage.getItem = () => { throw Object.assign(new Error(), { name: 'SecurityError' }); };
  workspace.draft();
  assert.equal(workspace.failed, true);
  assert.equal(workspace.conflicted, false);
  assert.match(workspace.status, /禁用/);
  context.localStorage.getItem = read;
  records.clear();
  workspace.draft();
  assert.equal(workspace.conflicted, true);
  assert.equal(records.size, 0);
});

test('cancelling history with a new draft leaves state, storage and stacks intact, resuming does not prompt twice', () => {
  const { create, records } = browser();
  const profile = editor();
  let approvals = 0;
  const workspace = create('sine', profile, { confirmDiscard: () => ++approvals === 2 });
  const data = profile.active.data;
  data.bands.push(band);
  data.suggestedStartFrequency = '20';
  data.draft.startFrequency = '20';
  workspace.change();
  data.draft.endFrequency = '30';
  data.draft.value = '8';
  workspace.draft();
  const original = profile.snapshot();
  const saved = [...records];
  assert.equal(workspace.undo(), false);
  assert.equal(approvals, 1);
  assert.equal(workspace.canUndo, true);
  assert.equal(workspace.canRedo, false);
  assert.deepEqual([...records], saved);
  assert.deepEqual(profile.state, original);
  assert.equal(workspace.undo(), true);
  assert.deepEqual(profile.active.data.bands, []);
  assert.equal(workspace.redo(), true);
  assert.deepEqual(profile.state, original);
  assert.equal(workspace.undo(), true);
  assert.equal(approvals, 2);
  profile.active.data.draft.value = '9';
  workspace.draft();
  assert.equal(workspace.redo(), false);
  assert.equal(approvals, 3);
});

test('undo after import and immediate redo restore original drafts without blocking, new edits do require consent', () => {
  const { create } = browser();
  const profile = editor();
  let approvals = 0;
  const workspace = create('sine', profile, { confirmDiscard: () => { approvals++; return false; } });
  profile.active.data.draft.value = '6';
  workspace.draft();
  workspace.replace([{ name: '新文件', bands: [band] }]);
  assert.equal(workspace.undo(), true);
  assert.equal(profile.active.data.draft.value, '6');
  assert.equal(workspace.redo(), true);
  assert.equal(workspace.undo(), true);
  assert.equal(approvals, 0);
  profile.active.data.draft.value = '8';
  workspace.draft();
  assert.equal(workspace.redo(), false);
  assert.equal(approvals, 1);
});

test('only affected curves with changed drafts need consent, including a pending add behind an unchanged edit', () => {
  const { create } = browser();
  const profile = editor();
  let approvals = 0;
  const workspace = create('sine', profile, { confirmDiscard: () => { approvals++; return false; } });
  profile.active.data.draft.value = '5';
  workspace.draft();
  profile.state.curves.push(curve(2));
  profile.state.activeId = 2;
  profile.state.nextId = 3;
  workspace.change();
  assert.equal(workspace.undo(), true);
  assert.equal(profile.active.data.draft.value, '5');
  assert.equal(workspace.redo(), true);
  const data = profile.active.data;
  data.bands.push(band);
  data.draft.startFrequency = '20';
  data.suggestedStartFrequency = '20';
  workspace.change();
  data.draft.unit = 'mm';
  workspace.draft();
  assert.equal(workspace.undo(), true);
  assert.equal(workspace.redo(), true);
  const edit = profile.active.data;
  edit.addDraft = edit.draft;
  edit.editingIndex = 0;
  edit.draft = { startFrequency: '10', endFrequency: '20', value: '3', unit: 'g' };
  workspace.draft();
  assert.equal(workspace.undo(), true);
  assert.equal(workspace.redo(), true);
  assert.equal(approvals, 0);
  profile.active.data.addDraft.endFrequency = '50';
  workspace.draft();
  assert.equal(workspace.undo(), false);
  assert.equal(approvals, 1);
});
