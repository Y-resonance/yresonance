import { useEffect } from 'react';
import { useApi } from '#/api/query';

/** Records a view of the open page. Share links pass their token. */
export function useTrackPageView(dashboardId?: string, pageId?: string, shareToken?: string) {
  const callApi = useApi();
  useEffect(() => {
    if (!dashboardId || !pageId) return;
    void callApi({ action: 'trackPageView', dashboardId, pageId, shareToken }).catch(
      () => undefined,
    );
  }, [dashboardId, pageId, shareToken, callApi]);
}
