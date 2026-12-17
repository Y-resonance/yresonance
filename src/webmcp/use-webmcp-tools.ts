import { useEffect, useState } from 'react';
import { inputSchemaFor, pageTools, type WebMcpOptions } from './catalog';
import { useApi } from '#/api/query';
import { apiRequestSchema } from '#/api/contracts';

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
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (typeof document.modelContext?.registerTool !== 'function') return;
    setAvailable(true);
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
            options.onToolUse?.(spec.action);
            const result = await callApi(request, { source: 'webmcp' });
            if (!spec.readOnly) await options.onMutation?.();
            return result;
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
    options.onToolUse,
    options.onMutation,
    callApi,
  ]);

  return { available };
}
