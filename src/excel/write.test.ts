import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from 'vitest';
import { createWorkbook } from './write';

test('Excel preserves typed cells and literal text across compression chunks', async () => {
  const book = createWorkbook();
  book.add({
    name: 'A & _x0041_',
    kind: 'data',
    definition: {
      type: 'table',
      title: 'Rates',
      dataSourceId: 'sales',
      dateRangeFieldId: 'day',
      dimensions: [{ fieldId: 'id' }, { fieldId: 'day' }],
      metrics: [
        { dataType: 'percent', source: { kind: 'field', fieldId: 'rate', aggregation: 'average' } },
      ],
      resultLimit: { mode: 'pagination', amount: 100 },
    },
    result: {
      columns: [
        { key: 'id', label: 'ID', kind: 'dimension', dataType: 'id' },
        { key: 'day', label: 'Day', kind: 'dimension', dataType: 'date' },
        { key: 'rate', label: 'Rate', kind: 'metric', dataType: 'percent' },
      ],
      rows: Array.from({ length: 1000 }, (_, i) => ({
        id: i === 999 ? '=1+2 & <x>' : '001',
        day: '2026-01-01',
        rate: 0.25,
      })),
    },
  });
  const files = unzipSync(new Uint8Array(await book.finish().arrayBuffer()));
  expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="A &amp; _x005F_x0041_"');
  const xml = strFromU8(files['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('>001</t>');
  expect(xml).toContain('>=1+2 &amp; &lt;x&gt;</t>');
  expect(xml).not.toContain('<f>');
  expect(xml).toContain('<v>46023</v>');
  expect(xml).toContain('<v>0.25</v>');
  const styles = strFromU8(files['xl/styles.xml']!);
  expect(styles).toContain('yyyy-mm-dd');
  expect(styles).toContain('#,##0.##%');
});
