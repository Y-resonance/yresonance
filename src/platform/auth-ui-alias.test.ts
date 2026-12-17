import { expect, test } from 'vitest';
import { selectedAuthAdapter } from './auth-ui-alias';

test('follows the active auth entry, not a commented-out one', () => {
  const config = `export default defineConfig({
    // auth: clerk(),
    /* auth: legacy(), */
    auth: oidc(),
  });`;

  expect(selectedAuthAdapter(config)).toBe('oidc');
  expect(selectedAuthAdapter('auth:// auth: clerk()\n oidc()')).toBe('oidc');
});

test('stops the build when the config selects no single auth adapter', () => {
  expect(() => selectedAuthAdapter('export default defineConfig({});')).toThrow(/exactly one/);
  expect(() => selectedAuthAdapter('auth: clerk(), auth: oidc()')).toThrow(/exactly one/);
});

test('allows an inline resource URL before the auth adapter', () => {
  expect(
    selectedAuthAdapter("mcp: { resourceUrl: () => 'https://app.test/mcp' }, auth: oidc()"),
  ).toBe('oidc');
});
