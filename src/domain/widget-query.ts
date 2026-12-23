import type { ApiRequest } from '#/api/contracts';
import type { ControlState, DashboardWidget, DrillPath, WidgetSort } from '#/domain/schema';
import { withViewerSort } from '#/domain/table-sort';

export function widgetQueryRequest({
  dashboardId,
  widget,
  controlState,
  drillPath,
  sort,
  preview,
  shareToken,
  page,
  refresh,
}: {
  dashboardId: string;
  widget: DashboardWidget;
  controlState: ControlState;
  drillPath?: DrillPath;
  // A viewer's table sort; leaves the saved one in place when undefined.
  sort?: WidgetSort;
  preview: boolean;
  shareToken?: string;
  page?: number;
  refresh?: boolean;
}): Extract<ApiRequest, { action: 'previewWidget' | 'queryWidget' }> {
  return preview
    ? {
        action: 'previewWidget',
        widgetId: widget.id,
        dashboardId,
        definition:
          widget.definition.type === 'table'
            ? withViewerSort(widget.definition, sort)
            : widget.definition,
        width: widget.layout.width,
        controlState,
        drillPath,
      }
    : {
        action: 'queryWidget',
        dashboardId,
        widgetId: widget.id,
        shareToken,
        controlState,
        drillPath,
        sort,
        page,
        refresh,
      };
}
