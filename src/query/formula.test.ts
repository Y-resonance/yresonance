import { describe, expect, it } from 'vitest';
import { compileFormula, formulaIdentifiers, type FormulaField } from './formula';

const fields: FormulaField[] = [
  { canonicalName: 'media_cost', sql: '"Media Cost"', type: 'number' },
  { canonicalName: 'impressions', sql: '"Impressions"', type: 'number' },
  { canonicalName: 'campaign', sql: '"Campaign"', type: 'text' },
];

describe('formula compiler', () => {
  it('bounds deeply nested and long flat formulas before recursive compilation', () => {
    for (const formula of [
      '('.repeat(300) + '1' + ')'.repeat(300),
      Array(300).fill('1').join('+'),
    ]) {
      expect(() => compileFormula(formula, { mode: 'row', fields })).toThrow(
        'Formula is too complex',
      );
    }
  });

  it.each([
    { mode: 'row' as const, formula: 'media_cost % 2' },
    { mode: 'row' as const, formula: '(media_cost / impressions) % 2' },
    { mode: 'aggregate' as const, formula: 'sum(media_cost) % 2' },
  ])('rejects unsupported BigQuery remainder formulas: $formula', ({ mode, formula }) => {
    expect(() => compileFormula(formula, { mode, fields, dialect: 'bigquery' })).toThrow(
      'BigQuery does not support remainder (%) formulas.',
    );
  });

  it('compiles aggregate formulas from allowlisted syntax and trusted fields', () => {
    expect(
      compileFormula('sum(media_cost) / sum(impressions) * 1000', {
        mode: 'aggregate',
        fields,
      }),
    ).toMatchObject({
      sql: '((SUM("Media Cost") / SUM("Impressions")) * 1000)',
      type: 'number',
      identifiers: ['media_cost', 'impressions'],
    });
  });

  it('compiles row formulas without exposing SQL syntax', () => {
    expect(
      compileFormula(`if(contains(campaign, 'Brand'), media_cost, 0)`, {
        mode: 'row',
        fields,
      }).sql,
    ).toBe(`CASE WHEN CONTAINS("Campaign", 'Brand') THEN "Media Cost" ELSE 0 END`);
  });

  it.each([
    "read_parquet('https://evil.example/file.parquet')",
    'sum(media_cost); attach database evil',
    'install httpfs',
    'sum(media_cost) over ()',
  ])('rejects SQL escape syntax: %s', (formula) => {
    expect(() => compileFormula(formula, { mode: 'aggregate', fields })).toThrow(
      /Unexpected|not allowed/u,
    );
  });

  it('checks identifiers, types, and aggregate level without DuckDB', () => {
    expect(() => compileFormula('sum(other_cost)', { mode: 'aggregate', fields })).toThrow(
      /Unknown formula field/u,
    );
    expect(() => compileFormula('lower(media_cost)', { mode: 'row', fields })).toThrow(
      /expects text/u,
    );
    expect(() => compileFormula('media_cost + 1', { mode: 'aggregate', fields })).toThrow(
      /must aggregate/u,
    );
    expect(() => compileFormula('sum(media_cost)', { mode: 'row', fields })).toThrow(
      /only allowed in aggregate/u,
    );
  });

  it('binds not around comparisons before boolean connectors', () => {
    expect(
      compileFormula("not campaign = 'Brand' and media_cost > 0", {
        mode: 'row',
        fields,
      }).sql,
    ).toBe(`((NOT ("Campaign" = 'Brand')) AND ("Media Cost" > 0))`);
  });

  it('preserves exact integer and decimal operands in SQL', () => {
    expect(compileFormula('impressions = 9007199254740993', { mode: 'row', fields }).sql).toBe(
      '("Impressions" = 9007199254740993)',
    );
    expect(
      compileFormula('sum(media_cost) * 0.1234567890123456789', { mode: 'aggregate', fields }).sql,
    ).toBe('(SUM("Media Cost") * 0.1234567890123456789)');
  });

  it.each(['true', 'false', 'null', 'not'])('resolves quoted "%s" as a field', (name) => {
    const formula = `not "${name}" = false`;
    expect(formulaIdentifiers(formula)).toEqual([name]);
    expect(
      compileFormula(formula, {
        mode: 'row',
        fields: [{ canonicalName: name, sql: '"Flag"', type: 'boolean' }],
      }),
    ).toEqual({ sql: '(NOT ("Flag" = FALSE))', type: 'boolean', identifiers: [name] });
  });

  it.each(['true "and" false', '"sum"(media_cost)'])('rejects quoted syntax in %s', (formula) => {
    expect(() => compileFormula(formula, { mode: 'aggregate', fields })).toThrow(/Unexpected/u);
  });

  it('rejects numeric literals that overflow to infinity', () => {
    expect(() => compileFormula('1e999', { mode: 'row', fields })).toThrow(/must be finite/u);
  });
});
