import { createHash } from 'node:crypto';
import { z } from 'zod';

export function previewResourceName(workerName: string, branch: string) {
  return `${workerName}-branch-${branchHash(branch)}`;
}

// The URL slug Cloudflare gives a branch's Preview, e.g. renovate/bun-1.x -> renovate-bun-1-x.
// Distinct branches can share a slug, so never use it to name isolated storage.
export function previewSlug(branch: string) {
  return branch.toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

export function previewClickhouseDatabase(branch: string) {
  return `yresonance_preview_${branchHash(branch)}`;
}

function branchHash(branch: string) {
  const name = z.string().min(1).max(250).parse(branch);
  if (name === 'main' || name === 'HEAD')
    throw new Error('An explicit non-production branch is required.');
  return createHash('sha256').update(name).digest('hex').slice(0, 16);
}
