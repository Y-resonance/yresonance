import { expect, test } from 'vitest';
import { selectedAuthAdapter } from './auth-ui-alias';

test('follows the active auth entry, not a commented-out one', () => {
  const config = `export default defineConfig({
    // auth: clerk(),
    /* auth: legacy(), */
    auth: oidc(),
  });`;

  expect(selectedAuthAdapter(config)).toBe('oidc');
  expect(selectedAuthAdapter('defineConfig({auth:// auth: clerk()\n oidc()})')).toBe('oidc');
});

test('stops the build when the config selects no single auth adapter', () => {
  expect(() => selectedAuthAdapter('export default defineConfig({});')).toThrow(/exactly one/);
  expect(() => selectedAuthAdapter('defineConfig({auth: clerk(), auth: oidc()})')).toThrow(
    /exactly one/,
  );
});

test('allows an inline resource URL before the auth adapter', () => {
  expect(
    selectedAuthAdapter(
      `defineConfig({ mcp: { resourceUrl: () => 'https://app.test/mcp' }, auth: oidc() })`,
    ),
  ).toBe('oidc');
});

test('ignores quotes in regex literals before the auth adapter', () => {
  expect(
    selectedAuthAdapter(`
    const normalize = (url: string) => url.replace(/"/g, '');
    export default defineConfig({ auth: oidc(), mcp: { resourceUrl: () => normalize("https://app.test/mcp") } });
  `),
  ).toBe('oidc');
});

test.each([
  'oidc() as AuthAdapter',
  'oidc() satisfies AuthAdapter',
  '(oidc as AuthFactory)()',
  '(<AuthAdapter>oidc())!',
])('selects the adapter through TypeScript syntax in %s', (expression) => {
  expect(selectedAuthAdapter(`defineConfig({ auth: ${expression} })`)).toBe('oidc');
});
