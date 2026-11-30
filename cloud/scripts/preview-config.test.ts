import { describe, expect, it } from 'vitest';
import { previewResourceName, previewSlug } from './preview-config';

describe('branch preview storage isolation', () => {
  it('keeps distinct branches separate even when their URL slugs would collide', () => {
    const names = ['feature/report', 'feature-report', 'feature/Report', 'feature/report-2'].map(
      (branch) => previewResourceName('yresonance', branch),
    );
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^[a-z0-9-]+$/);
      expect(name.length).toBeLessThanOrEqual(63);
    }
  });

  it.each(['main', 'HEAD', ''])('rejects an unsafe branch target: %s', (branch) => {
    expect(() => previewResourceName('yresonance', branch)).toThrow(Error);
  });

  // Container cleanup finds a branch's apps by this slug after Cloudflare deleted its Preview.
  it.each([
    ['renovate/clickhouse-clickhouse-server-26.x', 'renovate-clickhouse-clickhouse-server-26-x'],
    ['t3/support-auth-providers', 't3-support-auth-providers'],
  ])('derives the Cloudflare Preview slug of %s', (branch, slug) => {
    expect(previewSlug(branch)).toBe(slug);
  });
});
