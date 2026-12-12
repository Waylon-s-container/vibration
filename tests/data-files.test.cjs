const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const { exportFile, importFile } = require('../data-files.js');
const zip = require('../vendor/fflate.js');

const headers = '试验类型,曲线编号,曲线名称,起始频率 (Hz),终止频率 (Hz),单位,数值,终点量级 (g)';
const name = '验收, "A" <纵向> & 横向\n复测';
const samples = {
  random: [
    { name, bands: [
      { startFrequency: 20, endFrequency: 50, value: 6, unit: 'db' },
      { startFrequency: 50, endFrequency: 800, value: 9.61703842225, unit: 'si' },
      { startFrequency: 800, endFrequency: 2000, value: -6, unit: 'db' },
    ] },
    { name, bands: [{ startFrequency: 20.5, endFrequency: 50, value: 0.003, unit: 'g2' }] },
    { name: '', bands: [] },
  ],
  sine: [
    { name: '空曲线', bands: [] },
    { name: '  首尾空格  ', bands: [
      { startFrequency: 7, endFrequency: 20, value: 6.25, unit: 'mm' },
      { startFrequency: 20, endFrequency: 100, value: 0, unit: 'g' },
    ] },
  ],
  shock: [
    { name: '冲击', bands: [
      { startFrequency: 50, endFrequency: 100, value: 0.8, unit: 'bel' },
      { startFrequency: 100, endFrequency: 800, value: 56.786161, endValue: 900, unit: 'gEndpoints' },
      { startFrequency: 800, endFrequency: 3000, value: 900, unit: 'g' },
    ] },
    { name: '待参考', bands: [{ startFrequency: 10, endFrequency: 80, value: 0, unit: 'db' }] },
  ],
};

function file(format, content) {
  return Object.assign(new Blob([content]), { name: `频段.${format}` });
}

for (const format of ['csv', 'xlsx', 'json']) {
  for (const [mode, curves] of Object.entries(samples)) {
    test(`${format} preserves all ${mode} curves and band inputs`, async () => {
      const original = structuredClone(curves);
      const exported = await exportFile(mode, curves, format);
      assert.ok(exported instanceof Blob);
      assert.deepEqual(await importFile(mode, file(format.toUpperCase(), exported)), original);
      assert.deepEqual(curves, original);
      await assert.rejects(importFile(mode === 'shock' ? 'sine' : 'shock', file(format, exported)), /试验类型/);
    });
  }

  test(`${format} allows an isolated slope and rejects an entirely empty file`, async () => {
    const curves = [{ name: '低频', bands: [{ startFrequency: 20, endFrequency: 50, unit: 'db', value: 6 }] }];
    const saved = await exportFile('random', curves, format);
    assert.deepEqual(await importFile('random', saved), curves);
    await assert.rejects(async () => exportFile('random', [{ name: '空', bands: [] }], format), /至少.*频段/);
  });
}

test('CSV uses the shared Chinese headers, UTF-8 BOM and quoted multiline fields', async () => {
  const blob = await exportFile('random', samples.random, 'csv');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual(Array.from(bytes.slice(0, 3)), [239, 187, 191]);
  const text = await blob.text();
  assert.equal(text.split('\r\n')[0], headers);
  assert.ok(text.includes('"验收, ""A"" <纵向> & 横向\n复测"'));
  assert.ok(text.includes('(m/s²)²/Hz'));
  assert.deepEqual(await importFile('random', file('csv', text)), samples.random);
});

test('CSV preserves formula-like names as text and round-trips a literal apostrophe', async () => {
  const curves = ['=A1', '+1', "'=A1", '@名字', '-2', '含\r\n换行'].map((curveName) => ({
    name: curveName, bands: [{ startFrequency: 2, endFrequency: 3, unit: 'g', value: 1 }],
  }));
  const blob = await exportFile('sine', curves, 'csv');
  assert.doesNotMatch(await blob.text(), /,[=+@-]/);
  assert.deepEqual(await importFile('sine', file('csv', blob)), curves);
});

test('CSV reads reordered rows, compact numbers and blank lines', async () => {
  const csv = [headers, '', '冲击,2,高频,800,3000,g,900,', '冲击,1,低频,100,8e2,双端 g,56.786161,900', ''].join('\n');
  assert.deepEqual(await importFile('shock', file('csv', csv)), [
    { name: '低频', bands: [samples.shock[0].bands[1]] },
    { name: '高频', bands: [samples.shock[0].bands[2]] },
  ]);
});

test('CSV accepts the same full-width digits and minus signs as the on-page inputs', async () => {
  const csv = `${headers}\r\n随机振动,1,负斜率,２０,５０,dB/oct,−６．５,`;
  assert.deepEqual(await importFile('random', file('csv', csv)), [
    { name: '负斜率', bands: [{ startFrequency: 20, endFrequency: 50, value: -6.5, unit: 'db' }] },
  ]);
});

test('CSV rejects malformed rows, inconsistent curves and overlaps without returning partial data', async () => {
  const valid = '冲击,1,轴向,10,20,g,15,';
  for (const [invalid, reason] of [
    ['冲击,1,轴向,10,20,g,15,', /重叠/],
    ['冲击,1,横向,20,30,g,20,', /名称/],
    ['冲击,1,轴向,,,,,', /空曲线/],
    ['冲击,0,轴向,20,30,g,20,', /编号/],
    ['随机振动,2,横向,20,30,dB/oct,1,', /试验类型/],
    ['冲击,2,横向,20,30,mm,20,', /单位/],
    ['冲击,2,横向,20,30,双端 g,20,', /终点/],
    ['冲击,2,横向,20,30,g,20,1', /终点/],
    ['冲击,2,横向,20,30,g,0x10,', /数值/],
    ['冲击,2,横向,20,30,g,20,,99', /列/],
    ['冲击,2,"横向,20,30,g,20,', /引号/],
    ['冲击,2,"横向"错误,20,30,g,20,', /引号/],
  ]) {
    await assert.rejects(importFile('shock', file('csv', [headers, valid, invalid].join('\r\n'))), reason);
  }
  await assert.rejects(importFile('shock', file('csv', `${headers.replace('单位', '其他')}\n${valid}`)), /表头/);
});

test('JSON validates its version, mode, curve shapes, fields, units and frequency ranges', async () => {
  const json = { version: 1, mode: 'sine', curves: samples.sine };
  const band = samples.sine[1].bands[0];
  const load = (data) => importFile('sine', file('json', JSON.stringify(data)));
  assert.deepEqual(JSON.parse(await (await exportFile('sine', samples.sine, 'json')).text()), json);
  for (const data of [
    null, [], {}, { ...json, version: 2 }, { ...json, mode: 'random' }, { ...json, curves: [] },
    { ...json, curves: [{}] }, { ...json, curves: [{ name: 0, bands: [band] }] },
    { ...json, curves: [{ name: '纵向', bands: {} }] }, { ...json, curves: [{ name: '纵向', bands: [] }] },
  ]) await assert.rejects(load(data), /[\u3400-\u9fff]/);

  for (const invalid of [null, { ...band, value: '7' }, { ...band, value: -2 }, { ...band, value: null },
    { ...band, startFrequency: 0 }, { ...band, endFrequency: 7 }, { ...band, unit: 'db' },
    { ...band, unit: 'gEndpoints', endValue: 1 }, { ...band, endValue: 1 }, { ...band, extra: true },
  ]) await assert.rejects(load({ ...json, curves: [{ name, bands: [invalid] }] }), /[\u3400-\u9fff]/);

  await assert.rejects(load({ ...json, curves: [{ name, bands: [band, band] }] }), /重叠/);
  await assert.rejects(importFile('sine', file('json', '{')), /JSON/);
  await assert.rejects(importFile('sine', file('txt', '{}')), /格式/);
});

test('JSON rejects underflow while preserving genuine zeros and number-like names without reviver context', async () => {
  const legacy = vm.createContext({
    TextDecoder, VibrationConversions: require('../calculations.js'),
    JSON: { parse: (text, revive) => JSON.parse(text, (key, value) => revive(key, value)) },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../data-files.js'), 'utf8'), legacy);
  const curveName = '曲线 "1e-400" 和 -2E-500';
  const input = (value) => file('json', `{"version":1,"mode":"sine","curves":[{"name":${JSON.stringify(curveName)},
    "bands":[{"startFrequency":20,"endFrequency":50,"value":${value},"unit":"mm"}]}]}`);
  for (const load of [importFile, legacy.VibrationDataFiles.importFile]) {
    for (const token of ['1e-400', '-2.7E-999', `0.${'0'.repeat(350)}1`]) {
      await assert.rejects(load('sine', input(token)), /JSON.*数值.*范围/);
    }
    const [curve] = await load('sine', input('0.000e-400'));
    assert.equal(curve.name, curveName);
    assert.equal(curve.bands[0].value, 0);
    const [tiny] = await load('sine', input('5e-324'));
    assert.equal(tiny.bands[0].value, Number.MIN_VALUE);
  }
});

test('XLSX accepts shared strings, rich text, sparse cells and a relocated worksheet', async () => {
  const template = await exportFile('shock', samples.shock, 'xlsx');
  const contents = zip.unzipSync(new Uint8Array(await template.arrayBuffer()));
  const relations = 'xl/_rels/workbook.xml.rels';
  const sheet = 'xl/worksheets/sheet1.xml';
  const worksheet = zip.strFromU8(contents[sheet]);
  const row = '<row r="5"><c r="A5" t="s"><v>0</v></c><c r="B5"><v>1</v></c>' +
    '<c r="C5" t="s"><v>1</v></c><c r="D5"><v>20</v></c><c r="E5"><v>60</v></c>' +
    '<c r="F5" t="s"><v>2</v></c><c r="G5"><v>11</v></c></row>';
  contents['xl/sharedStrings.xml'] = zip.strToU8('<sst><si><t>冲击</t></si><si><r><t>甲</t></r><r><t>乙</t></r></si><si><t>g</t></si></sst>');
  contents[relations] = zip.strToU8(zip.strFromU8(contents[relations]).replace('worksheets/sheet1.xml', 'worksheets/input.xml'));
  delete contents[sheet];
  const load = (data) => {
    contents['xl/worksheets/input.xml'] = zip.strToU8(worksheet.replace(/<\/row>[\s\S]*?<\/sheetData>/, `</row>${data}</sheetData>`));
    return importFile('shock', file('xlsx', zip.zipSync(contents)));
  };
  assert.deepEqual(await load(row), [{ name: '甲乙', bands: [{ startFrequency: 20, endFrequency: 60, unit: 'g', value: 11 }] }]);
  await assert.rejects(load(row.replace('<v>11</v>', '<f>1+10</f><v>11</v>')), /公式/);
  await assert.rejects(load(row.replace('r="G5"', 'r="H5"')), /数值|终点/);
  await assert.rejects(importFile('shock', file('xlsx', '损坏的文件')), /Excel|xlsx/i);
});

test('browser classic scripts can round-trip workbooks without a server', async () => {
  const context = vm.createContext({ Blob, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer });
  for (const script of ['calculations', 'vendor/fflate', 'vendor/sax', 'data-files']) {
    vm.runInContext(fs.readFileSync(require.resolve(`../${script}.js`), 'utf8'), context);
  }
  const engine = context.VibrationDataFiles;
  const book = await engine.exportFile('sine', samples.sine, 'xlsx');
  assert.deepEqual(structuredClone(await engine.importFile('sine', file('xlsx', book))), samples.sine);
});
