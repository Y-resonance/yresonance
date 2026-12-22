import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes } from 'mdast';
import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { excelCell, maxCells, sheetRows, sizeError } from '../domain/export-data';
import type { ExcelSheet } from './types';

function plainText(node: Nodes): string {
  switch (node.type) {
    case 'html':
    case 'definition':
      return '';
    case 'break':
      return '\n';
    case 'list':
      return node.children
        .map(
          (item, index) =>
            (node.ordered ? (node.start ?? 1) + index + '. ' : '• ') + plainText(item),
        )
        .join('\n');
    case 'root':
    case 'listItem':
    case 'blockquote':
      return node.children.map(plainText).join('\n');
    default:
      if ('value' in node) return node.value;
      return 'children' in node ? node.children.map(plainText).join('') : '';
  }
}

function textSheet(markdown: string) {
  return plainText(fromMarkdown(markdown))
    .split('\n')
    .flatMap((line) => line.match(/.{1,100}(?:\s|$)|.{1,100}/gu) ?? ['']);
}

const schema = 'http://schemas.openxmlformats.org';
const main = schema + '/spreadsheetml/2006/main';
const rel = schema + '/officeDocument/2006/relationships';
const mime = 'application/vnd.openxmlformats-officedocument.';
function xml(value: string) {
  return value
    .replace(/(?![\t\n\r])[\p{Cc}\ufffe\uffff]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function excelDate(value: Date) {
  const days = value.getTime() / 86400000 + 25569;
  return days < 61 ? days - 1 : days;
}

function columnName(index: number) {
  let name = '';
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function relationships(entries: [string, string][]) {
  return (
    `<Relationships xmlns="${schema}/package/2006/relationships">` +
    entries
      .map(
        ([type, target], i) =>
          `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`,
      )
      .join('') +
    '</Relationships>'
  );
}

// Excel decodes _xHHHH_ sequences in both text cells and worksheet names.
function spreadsheetString(value: string) {
  return xml(value.replace(/_(?=x[\da-f]{4}_)/gi, '_x005F_'));
}

// Use inline strings so even a column of unique IDs needs no workbook-wide string table.
function text(ref: string, value: string, style = 0) {
  if (value.length > 32767) throw new Error(sizeError);
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${spreadsheetString(value)}</t></is></c>`;
}

export function createWorkbook() {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk as Uint8Array<ArrayBuffer>);
  });
  const names: string[] = [];
  const formats = new Map<string, number>();
  let cells = 0;
  let overrides = '';
  function file(path: string, data: string | Uint8Array, type?: string) {
    const entry = new ZipDeflate(path, { level: typeof data === 'string' ? 6 : 0 });
    zip.add(entry);
    entry.push(typeof data === 'string' ? strToU8(data) : data, true);
    if (type) overrides += `<Override PartName="/${path}" ContentType="${mime}${type}+xml"/>`;
  }
  function image(input: Extract<ExcelSheet, { kind: 'image' }>, id: number) {
    const name = `sheet${id}-image1.${input.format}`;
    file('xl/media/' + name, new Uint8Array(input.content));
    file(
      `xl/worksheets/_rels/sheet${id}.xml.rels`,
      relationships([['drawing', `../drawings/drawing${id}.xml`]]),
    );
    file(`xl/drawings/_rels/drawing${id}.xml.rels`, relationships([['image', '../media/' + name]]));
    // DrawingML uses 914400 units per inch at 96 pixels per inch.
    file(
      `xl/drawings/drawing${id}.xml`,
      `<xdr:wsDr xmlns:xdr="${schema}/drawingml/2006/spreadsheetDrawing" xmlns:a="${schema}/drawingml/2006/main" xmlns:r="${rel}">
      <xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
      <xdr:ext cx="${input.width * 9525}" cy="${input.height * 9525}"/>
      <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Image"/><xdr:cNvPicPr/></xdr:nvPicPr>
      <xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>
      <xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/>
      </xdr:oneCellAnchor></xdr:wsDr>`,
      'drawing',
    );
  }

  function add(input: ExcelSheet) {
    const id = names.push(input.name);
    const path = `xl/worksheets/sheet${id}.xml`;
    overrides += `<Override PartName="/${path}" ContentType="${mime}spreadsheetml.worksheet+xml"/>`;
    const entry = new ZipDeflate(path);
    zip.add(entry);
    const table = input.kind === 'data' ? sheetRows(input.definition, input.result) : undefined;
    const width = input.kind === 'text' ? 110 : 22;
    let buffer = `<worksheet xmlns="${main}" xmlns:r="${rel}"><cols><col min="1" max="${table?.columns.length || 1}" width="${width}" customWidth="1"/></cols><sheetData>`;
    let row = 0;
    function append(value: string) {
      buffer += value;
      if (buffer.length >= 65536) {
        entry.push(strToU8(buffer));
        buffer = '';
      }
    }
    function startRow(count: number) {
      cells += count;
      if (cells > maxCells) throw new Error(sizeError);
      append(`<row r="${++row}">`);
    }
    function line(value: string) {
      startRow(1);
      append(text('A' + row, value, 2) + '</row>');
    }
    if (input.kind === 'text') for (const value of textSheet(input.markdown)) line(value);
    if (input.kind === 'data' && table) {
      if (input.range) line(input.range);
      startRow(table.columns.length);
      const letters = table.columns.map((column, i) => {
        const letter = columnName(i);
        append(text(letter + row, column.label, 1));
        return letter;
      });
      append('</row>');
      for (const values of table.data) {
        startRow(values.length);
        values.forEach((value, i) => {
          const cell = excelCell(value, table.columns[i]!);
          if (!cell) return;
          const ref = letters[i]! + row;
          if (typeof cell.value === 'string') return append(text(ref, cell.value));
          const format = cell.format!;
          if (!formats.has(format)) formats.set(format, formats.size);
          // Excel includes a fictitious leap day on 1900-02-29.
          const serial = cell.value instanceof Date ? excelDate(cell.value) : cell.value;
          append(`<c r="${ref}" s="${3 + formats.get(format)!}"><v>${serial}</v></c>`);
        });
        append('</row>');
      }
    }
    append('</sheetData>');
    if (input.kind === 'image') append('<drawing r:id="rId1"/>');
    entry.push(strToU8(buffer + '</worksheet>'), true);
    if (input.kind === 'image') image(input, id);
  }
  function finish() {
    const styles = [...formats.keys()];
    file(
      'xl/styles.xml',
      `<styleSheet xmlns="${main}">
      <numFmts count="${styles.length}">${styles.map((format, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(format)}"/>`).join('')}</numFmts>
      <fonts count="2"><font/><font><b/></font></fonts>
      <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
      <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="${styles.length + 3}"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf>
      ${styles.map((_, i) => `<xf xfId="0" numFmtId="${164 + i}" applyNumberFormat="1"/>`).join('')}</cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
      'spreadsheetml.styles',
    );
    file(
      'xl/workbook.xml',
      `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>` +
        names
          .map(
            (name, i) =>
              `<sheet name="${spreadsheetString(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join('') +
        '</sheets></workbook>',
      'spreadsheetml.sheet.main',
    );
    file(
      'xl/_rels/workbook.xml.rels',
      relationships([
        ...names.map((_, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]),
        ['styles', 'styles.xml'],
      ]),
    );
    file('_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']]));
    file(
      '[Content_Types].xml',
      `<Types xmlns="${schema}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${overrides}</Types>`,
    );
    zip.end();
    return new Blob(chunks);
  }
  return { add, finish };
}
