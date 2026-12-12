(() => {
  'use strict';

  const commonJs = typeof module !== 'undefined' && module.exports;
  const calc = commonJs ? require('./calculations.js') : globalThis.VibrationConversions;
  const zip = commonJs ? require('./vendor/fflate.js') : globalThis.fflate;
  const sax = commonJs ? require('./vendor/sax.js') : globalThis.sax;
  const headers = ['试验类型', '曲线编号', '曲线名称', '起始频率 (Hz)', '终止频率 (Hz)', '单位', '数值', '终点量级 (g)'];
  const modes = {
    random: {
      name: '随机振动', build: calc.integratePsdBands, pending: 'MISSING_PSD_REFERENCE',
      units: { db: 'dB/oct', g2: 'g²/Hz', si: '(m/s²)²/Hz' },
    },
    sine: { name: '正弦振动', build: calc.buildSineBands, units: { mm: 'mm', g: 'g' } },
    shock: {
      name: '冲击', build: calc.buildShockBands, pending: 'MISSING_SHOCK_REFERENCE',
      units: { db: 'dB/oct', bel: 'B/oct', g: 'g', gEndpoints: '双端 g' },
    },
  };
  const types = {
    csv: 'text/csv;charset=utf-8',
    json: 'application/json;charset=utf-8',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  const maxFileBytes = 16 * 1024 * 1024;
  const maxXmlBytes = 64 * 1024 * 1024;
  const sheetName = '频段数据';

  class DataFileError extends Error {}

  function modeConfig(mode) {
    if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) throw new DataFileError('试验类型无效。');
    return modes[mode];
  }

  function checkFields(record, fields, location) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        Object.keys(record).length !== fields.length || !fields.every((key) => Object.hasOwn(record, key))) {
      throw new DataFileError(`${location}字段不完整或含有多余字段。`);
    }
  }

  function checkedCurves(config, curves) {
    if (!Array.isArray(curves)) throw new DataFileError('曲线列表格式不正确。');
    const result = curves.map((curve, index) => {
      const location = `第 ${index + 1} 条曲线`;
      checkFields(curve, ['name', 'bands'], location);
      if (typeof curve.name !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(curve.name)) {
        throw new DataFileError(`${location}名称无效。`);
      }
      if (!Array.isArray(curve.bands)) throw new DataFileError(`${location}的频段列表格式不正确。`);
      const bands = curve.bands.map((band, row) => {
        const position = `${location}第 ${row + 1} 段`;
        if (typeof band?.unit !== 'string' || !Object.hasOwn(config.units, band.unit)) {
          throw new DataFileError(`${position}的单位不适用于${config.name}。`);
        }
        const fields = ['startFrequency', 'endFrequency', 'unit', 'value'];
        if (band.unit === 'gEndpoints') fields.push('endValue');
        checkFields(band, fields, position);
        return { ...band };
      });
      if (bands.length) {
        try {
          config.build(bands);
        } catch (error) {
          if (!config.pending || error.code !== config.pending) {
            throw new DataFileError(`${location}，${error.message}`);
          }
        }
      }
      bands.sort((first, second) => first.startFrequency - second.startFrequency);
      return { name: curve.name, bands };
    });
    if (!result.some((curve) => curve.bands.length)) throw new DataFileError('请至少提供一个有效频段。');
    return result;
  }

  function hasNonzeroSignificand(text) {
    return /[1-9]/.test(text.split(/[eE]/, 1)[0]);
  }

  function jsonHasUnderflow(text) {
    const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    for (const [token] of text.matchAll(tokens)) {
      if (token[0] !== '"' && Number(token) === 0 && hasNonzeroSignificand(token)) return true;
    }
    return false;
  }

  function jsonCurves(mode, text) {
    let data;
    let underflow = false;
    let needsTokenScan = false;
    try {
      data = JSON.parse(text, (key, value, context) => {
        if (value === 0) {
          if (context?.source === undefined) needsTokenScan = true;
          else if (hasNonzeroSignificand(context.source)) underflow = true;
        }
        return value;
      });
    } catch {
      throw new DataFileError('JSON 格式不正确，请检查文件内容。');
    }
    if (underflow || (needsTokenScan && jsonHasUnderflow(text))) {
      throw new DataFileError('JSON 数值过小，超出可表示的范围。');
    }
    checkFields(data, ['version', 'mode', 'curves'], 'JSON 文件');
    if (data.version !== 1) throw new DataFileError('暂不支持此 JSON 文件版本。');
    if (data.mode !== mode) throw new DataFileError(`试验类型不符，请导入${modes[mode].name}文件。`);
    return data.curves;
  }

  function tableRows(config, curves) {
    const rows = [headers];
    curves.forEach(({ name, bands }, index) => {
      const identity = [config.name, index + 1, name];
      if (!bands.length) rows.push([...identity, '', '', '', '', '']);
      for (const band of bands) {
        rows.push([...identity, band.startFrequency, band.endFrequency, config.units[band.unit], band.value, band.endValue ?? '']);
      }
    });
    return rows;
  }

  function tableNumber(raw, label, row) {
    const text = raw.replace(/[\uFF01-\uFF5E]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
      .replaceAll('−', '-');
    const value = Number(text);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(value) ||
        (value === 0 && hasNonzeroSignificand(text))) {
      throw new DataFileError(`第 ${row} 行的${label}必须是有效数值。`);
    }
    return value;
  }

  function tableCurves(config, rows, isCsv) {
    const header = rows.shift()?.map((value) => value.trim());
    if (header?.length !== headers.length || !headers.every((label) => header.includes(label))) {
      throw new DataFileError(`表头不匹配，请使用导出的模板。所需列为${headers.join('、')}。`);
    }
    const positions = headers.map((label) => header.indexOf(label));
    const unitCodes = new Map(Object.entries(config.units).map(([code, label]) => [label, code]));
    const records = new Map();
    rows.forEach((cells, index) => {
      if (!cells.some((cell) => cell.trim())) return;
      const row = cells.rowNumber ?? index + 2;
      if (cells.length > headers.length) throw new DataFileError(`第 ${row} 行有多余列。`);
      const fields = positions.map((position) => cells[position] ?? '');
      const [type, id, , start, end, label, amount, endAmount] = fields.map((value) => value.trim());
      if (type !== config.name) throw new DataFileError(`第 ${row} 行试验类型不符，请导入${config.name}文件。`);
      if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1) {
        throw new DataFileError(`第 ${row} 行曲线编号必须为正整数。`);
      }
      const number = Number(id);
      const name = isCsv ? fields[2].replace(/^'(?='|\s*[=+@-]|[\t\r\n])/, '') : fields[2];
      const curve = records.get(number);
      const empty = !start && !end && !label && !amount && !endAmount;
      if (curve && curve.name !== name) throw new DataFileError(`第 ${row} 行与同编号的曲线名称不一致。`);
      if (curve && (empty || !curve.bands.length)) throw new DataFileError(`第 ${row} 行与空曲线编号重复。`);
      if (!curve) records.set(number, { name, bands: [] });
      if (empty) return;
      const unit = unitCodes.get(label);
      if (!unit) throw new DataFileError(`第 ${row} 行的单位不适用于${config.name}。`);
      const band = {
        startFrequency: tableNumber(start, '起始频率', row),
        endFrequency: tableNumber(end, '终止频率', row),
        unit, value: tableNumber(amount, '数值', row),
      };
      if (unit === 'gEndpoints') band.endValue = tableNumber(endAmount, '终点量级', row);
      else if (endAmount) throw new DataFileError(`第 ${row} 行仅「双端 g」可以填写终点量级。`);
      records.get(number).bands.push(band);
    });
    return [...records.keys()].sort((first, second) => first - second).map((key) => records.get(key));
  }

  function csvCell(value, column) {
    let text = String(value);
    if (column === 2 && /^(?:'|\s*[=+@-]|[\t\r\n])/.test(text)) text = `'${text}`;
    return /[\r\n,"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  function csvRows(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let closed = false;
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (quoted) {
        if (character !== '"') field += character;
        else if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closed = true;
        }
      } else if (character === ',' || character === '\n' || character === '\r') {
        row.push(field);
        if (character === ',' && row.length >= headers.length) {
          throw new DataFileError(`CSV 第 ${rows.length + 1} 行有多余列。`);
        }
        field = '';
        closed = false;
        if (character !== ',') {
          rows.push(row);
          row = [];
          if (character === '\r' && text[index + 1] === '\n') index += 1;
        }
      } else if (closed || (character === '"' && field !== '')) {
        throw new DataFileError(`CSV 第 ${rows.length + 1} 行引号格式错误。`);
      } else if (character === '"') quoted = true;
      else field += character;
    }
    if (quoted) throw new DataFileError(`CSV 第 ${rows.length + 1} 行引号未闭合。`);
    if (field || closed || row.length) rows.push([...row, field]);
    return rows;
  }

  const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const officeRelations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageNamespace = 'http://schemas.openxmlformats.org/package/2006';
  const contentTypePrefix = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const columnLetters = 'ABCDEFGH';

  function spreadsheetCell(value, column, row) {
    const reference = `${columnLetters[column]}${row}`;
    if (typeof value === 'number') return `<c r="${reference}"><v>${value}</v></c>`;
    if (value === '') return '';
    if (value.length > 32767) throw new DataFileError(`第 ${row} 行文字超过 Excel 单元格长度限制。`);
    const escaped = value.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
    const style = row === 1 ? ' s="1"' : '';
    return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${escaped}</t></is></c>`;
  }

  function writeWorkbook(rows) {
    if (rows.length > 1048576) throw new DataFileError('频段数量超过 Excel 行数限制。');
    const columns = [15, 13, 30, 20, 20, 19, 20, 20].map((width, index) =>
      `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
    const content = rows.map((cells, index) => {
      const row = index + 1;
      const values = cells.map((value, column) => spreadsheetCell(value, column, row));
      return `<row r="${row}">${values.join('')}</row>`;
    }).join('');
    const files = {
      '[Content_Types].xml': `<Types xmlns="${packageNamespace}/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/xl/workbook.xml" ContentType="${contentTypePrefix}.sheet.main+xml"/>
        <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${contentTypePrefix}.worksheet+xml"/>
        <Override PartName="/xl/styles.xml" ContentType="${contentTypePrefix}.styles+xml"/>
      </Types>`,
      '_rels/.rels': `<Relationships xmlns="${packageNamespace}/relationships">
        <Relationship Id="rId1" Type="${officeRelations}/officeDocument" Target="xl/workbook.xml"/>
      </Relationships>`,
      'xl/workbook.xml': `<workbook xmlns="${sheetNamespace}" xmlns:r="${officeRelations}">
        <sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageNamespace}/relationships">
        <Relationship Id="rId1" Type="${officeRelations}/worksheet" Target="worksheets/sheet1.xml"/>
        <Relationship Id="rId2" Type="${officeRelations}/styles" Target="styles.xml"/>
      </Relationships>`,
      'xl/styles.xml': `<styleSheet xmlns="${sheetNamespace}">
        <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>
          <font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
        <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
          <fill><patternFill patternType="solid"><fgColor rgb="FF17675F"/><bgColor indexed="64"/></patternFill></fill></fills>
        <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
        <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
        <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
          <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
        <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
      </styleSheet>`,
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="${sheetNamespace}">
        <dimension ref="A1:H${rows.length}"/>
        <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
        <cols>${columns}</cols><sheetData>${content}</sheetData><autoFilter ref="A1:H${rows.length}"/>
      </worksheet>`,
    };
    const parts = {};
    for (const [path, xml] of Object.entries(files)) parts[path] = zip.strToU8(xml);
    const xmlSize = Object.values(parts).reduce((sum, part) => sum + part.length, 0);
    if (xmlSize > maxXmlBytes) throw new DataFileError('Excel 工作表过大。');
    return zip.zipSync(parts, { level: 6 });
  }

  function decode(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new DataFileError('文字编码无效，请将文件保存为 UTF-8 格式。');
    }
  }

  function parseXml(bytes, { open, text, close }) {
    if (!bytes) throw new DataFileError('Excel 工作簿缺少必需的数据表或关联文件。');
    const parser = sax.parser(true, { strictEntities: true });
    const stack = [];
    parser.ondoctype = () => { throw new DataFileError('Excel 文件包含不支持的 XML 文档类型。'); };
    parser.onopentag = (element) => {
      const name = element.name.split(':').pop();
      open?.(name, element.attributes, stack.at(-1));
      stack.push(name);
    };
    parser.ontext = parser.oncdata = (value) => text?.(value, stack.at(-1));
    parser.onclosetag = () => close?.(stack.pop());
    parser.write(decode(bytes)).close();
  }

  function readWorkbookPaths(files) {
    const sheets = [];
    parseXml(files['xl/workbook.xml'], {
      open(name, attributes) {
        if (name !== 'sheet') return;
        const idKey = Object.keys(attributes).find((key) => key.endsWith(':id'));
        sheets.push({ name: attributes.name, id: attributes[idKey] });
      },
    });
    const selected = sheets.find((sheet) => sheet.name === sheetName) ?? sheets[0];
    if (!selected?.id) throw new DataFileError('Excel 工作簿未找到数据表。');
    let worksheet;
    let sharedStrings = 'xl/sharedStrings.xml';
    parseXml(files['xl/_rels/workbook.xml.rels'], {
      open(name, { Id, Target, TargetMode, Type }) {
        if (name !== 'Relationship' || TargetMode === 'External') return;
        const path = Target.startsWith('/') ? Target.slice(1) : `xl/${Target.replace(/^\.\//, '')}`;
        if (Type.endsWith('/worksheet') && Id === selected.id) worksheet = path;
        if (Type.endsWith('/sharedStrings')) sharedStrings = path;
      },
    });
    return { worksheet: files[worksheet], sharedStrings: files[sharedStrings] };
  }

  function excelText(value) {
    return value.replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  }

  function readSharedStrings(bytes) {
    const strings = [];
    if (!bytes) return strings;
    let value = '';
    let phonetic = false;
    parseXml(bytes, {
      open(name) {
        if (name === 'si') value = '';
        if (name === 'rPh') phonetic = true;
      },
      text(part, tag) {
        if (tag === 't' && !phonetic) value += part;
      },
      close(name) {
        if (name === 'rPh') phonetic = false;
        if (name === 'si') strings.push(excelText(value));
      },
    });
    return strings;
  }

  function readSheet(bytes, strings) {
    const rows = [];
    let row;
    let column;
    let cell;
    let phonetic = false;
    parseXml(bytes, {
      open(name, attributes, parent) {
        if (name === 'row' && parent === 'sheetData') {
          row = [];
          row.rowNumber = Number(attributes.r) || rows.length + 1;
          column = -1;
        } else if (name === 'c' && row) {
          const reference = attributes.r?.match(/^([A-Z]+)\d+$/);
          column = reference ? columnLetters.indexOf(reference[1]) : column + 1;
          if (reference && reference[1].length !== 1) column = -1;
          cell = { type: attributes.t || 'n', value: '' };
        } else if (name === 'f' && cell) {
          throw new DataFileError(`Excel 第 ${row.rowNumber} 行含公式，请先将公式粘贴为数值。`);
        } else if (name === 'rPh') phonetic = true;
      },
      text(part, tag) {
        if (cell && (tag === 'v' || (tag === 't' && !phonetic))) cell.value += part;
      },
      close(name) {
        if (name === 'rPh') phonetic = false;
        if (name === 'c' && cell) {
          const { type, value } = cell;
          cell = undefined;
          if (value === '') return;
          if (column < 0 || column >= headers.length || Object.hasOwn(row, column)) {
            throw new DataFileError(`Excel 第 ${row.rowNumber} 行有多余列或重复单元格。`);
          }
          if (type === 's') {
            if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) {
              throw new DataFileError(`Excel 第 ${row.rowNumber} 行引用了无效的共享字符串。`);
            }
            row[column] = strings[Number(value)];
          } else if (type === 'inlineStr' || type === 'str') row[column] = excelText(value);
          else if (type === 'n') row[column] = value;
          else throw new DataFileError(`Excel 第 ${row.rowNumber} 行存在无法读取的单元格，请使用文本或数字。`);
        }
        if (name === 'row' && row) {
          if (row.length) rows.push(row);
          row = undefined;
        }
      },
    });
    return rows;
  }

  function workbookRows(bytes) {
    try {
      let size = 0;
      const files = zip.unzipSync(bytes, {
        filter(entry) {
          if (!/^xl\/.+\.(xml|rels)$/.test(entry.name)) return false;
          size += entry.originalSize;
          if (size > maxXmlBytes) throw new DataFileError('Excel 解压后的数据过大，请精简工作簿。');
          return true;
        },
      });
      const { worksheet, sharedStrings } = readWorkbookPaths(files);
      return readSheet(worksheet, readSharedStrings(sharedStrings));
    } catch (error) {
      if (error instanceof DataFileError) throw error;
      throw new DataFileError('无法读取 Excel 工作簿，请检查文件是否为有效的 .xlsx 文件。');
    }
  }

  async function exportFile(mode, curves, format) {
    const config = modeConfig(mode);
    if (!Object.hasOwn(types, format)) throw new DataFileError('导出格式必须是 CSV、Excel 或 JSON。');
    const validated = checkedCurves(config, curves);
    let data;
    if (format === 'json') data = JSON.stringify({ version: 1, mode, curves: validated }, null, 2);
    else {
      const rows = tableRows(config, validated);
      data = format === 'xlsx' ? writeWorkbook(rows) : `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
    }
    const file = new Blob([data], { type: types[format] });
    if (file.size > maxFileBytes) throw new DataFileError('导出文件超过 16 MB，请精简数据。');
    return file;
  }

  async function importFile(mode, file) {
    const config = modeConfig(mode);
    const format = file?.name ? file.name.split('.').pop().toLowerCase()
      : Object.keys(types).find((key) => types[key] === file?.type);
    if (!Object.hasOwn(types, format)) throw new DataFileError('请选择 CSV、Excel (.xlsx) 或 JSON 格式的文件。');
    if (file.size > maxFileBytes) throw new DataFileError('文件超过 16 MB，请精简数据后重试。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length) throw new DataFileError('文件为空，请检查文件内容。');
    const curves = format === 'json' ? jsonCurves(mode, decode(bytes))
      : tableCurves(config, format === 'xlsx' ? workbookRows(bytes) : csvRows(decode(bytes)), format === 'csv');
    return checkedCurves(config, curves);
  }

  const api = { exportFile, importFile };
  if (commonJs) module.exports = api;
  else globalThis.VibrationDataFiles = api;
})();
