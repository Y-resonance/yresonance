import { z } from 'zod';

// Shared by cloud/cloudflare.config.ts and the Bun preview scripts, which cannot load that config.
export const accountId = '17c619232f5d84567cd69896e892f326';
export const workerName = 'yresonance';

// `cloud/scripts/preview-resources.ts prepare` records a branch's isolated resources here;
// branch Preview builds bind them. Gitignored.
export const branchResourcesPath = new URL('./.preview-branch.json', import.meta.url);

export const branchResourcesSchema = z.object({
  hyperdriveId: z.string().min(1),
  kvNamespaceId: z.string().min(1),
  resourceName: z.string().min(1),
  clickhouseDatabase: z.string().min(1),
  // Each Preview needs its own container application. This keeps Wrangler's naming, which
  // `preview-resources.ts cleanup` matches by its `<worker>_<slug>_` prefix.
  containerName: z.string().min(1),
});
