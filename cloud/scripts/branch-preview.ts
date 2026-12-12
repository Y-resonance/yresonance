import { $ } from 'bun';
import { z } from 'zod';

// Workers Builds runs `build` and `deploy` for every pushed branch except main.
// Renovate branches skip their Preview: each Preview holds one of the limited Postgres preview
// slots (see postgres-preview.ts), and GitHub Actions already checks dependency updates.
const step = z.enum(['build', 'deploy']).parse(process.argv[2]);
const branch = process.env.WORKERS_CI_BRANCH ?? '';

if (branch.startsWith('renovate/')) {
  console.info('yresonance.branch_preview_skipped', { step, branch, reason: 'renovate' });
} else if (step === 'build') {
  await $`bun run cloud/scripts/preview-resources.ts prepare`;
  // Evaluates cloud/cloudflare.config.ts for a Preview, binding the resources prepared above.
  await $`bun run build`.env({ ...process.env, CLOUDFLARE_PREVIEW_BUILD: 'true' });
} else {
  await $`cf previews deploy --prebuilt`;
}
