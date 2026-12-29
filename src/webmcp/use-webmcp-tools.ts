import { useEffect } from 'react';
import { inputSchemaFor, pageTools, type WebMcpOptions } from './catalog';
import { useApi } from '#/api/query';
import { apiRequestSchema, type ApiRequest } from '#/api/contracts';

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>, options?: { signal: AbortSignal }) => Promise<unknown>;
}

interface ModelContext {
  registerTool(tool: ToolDefinition, options?: { signal: AbortSignal }): Promise<void>;
}

declare global {
  interface Document {
    modelContext?: ModelContext;
  }
}

export function useWebMcpTools(options: WebMcpOptions) {
  const callApi = useApi();

  useEffect(() => {
    if (typeof document.modelContext?.registerTool !== 'function') return;
    const controller = new AbortController();
    for (const spec of pageTools(options)) {
      const registration = document.modelContext.registerTool(
        {
          name: spec.action,
          description: spec.description,
          inputSchema: inputSchemaFor(spec.action, spec.fixed),
          annotations: { readOnlyHint: spec.readOnly },
          execute: async (input) => {
            const request = apiRequestSchema.parse({
              ...input,
              action: spec.action,
              ...spec.fixed,
            });
            const result = callApi(request, { source: 'webmcp' });
            if (spec.readOnly || !options.onMutation) return result;
            return refreshAfterWrite(result, spec.action, options.onMutation);
          },
        },
        { signal: controller.signal },
      );
      void registration.catch((error: unknown) => {
        if (controller.signal.aborted && error === controller.signal.reason) return;
        console.warn('WebMCP tool registration failed', spec.action, error);
      });
    }
    return () => controller.abort();
  }, [
    options.dashboardId,
    options.shareToken,
    options.canCreate,
    options.canEdit,
    options.canManageDataSources,
    options.isEditor,
    options.isAdmin,
    options.onMutation,
    callApi,
  ]);
}

export async function refreshAfterWrite(
  write: Promise<unknown>,
  action: ApiRequest['action'],
  refresh: () => void | Promise<void>,
) {
  const result = await write;
  try {
    await refresh();
  } catch (error) {
    // Rejecting here could prompt an agent to repeat a write that already succeeded.
    console.warn('WebMCP write succeeded but the page failed to refresh', action, error);
  }
  return result;
}
