import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '#/api/client';
import { HEARTBEAT_MS } from '#/domain/collaboration';
import { createSerialQueue } from '#/domain/serial-queue';
import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from '#/components/ui/avatar';

export interface PresentEditor {
  userId: string;
  name: string | null;
  imageUrl: string | null;
  color: string;
}

/** A held widget. `mine` is this tab's own claim; `you` is the same person, maybe another tab. */
export interface WidgetLock {
  widgetId: string;
  userId: string;
  name: string | null;
  color: string;
  mine: boolean;
  you: boolean;
}

interface PresenceResponse {
  updatedAt: string;
  editors: PresentEditor[];
  locks: WidgetLock[];
  refused: string[];
}

export function lockHolderLabel(lock: WidgetLock) {
  return lock.you ? 'you in another tab' : (lock.name ?? 'another editor');
}

/**
 * Keeps this tab present on an open dashboard while `enabled`, holds the widgets passed to
 * `claim`, and reports everyone else and what they hold. `onSaved` receives the dashboard's
 * `updatedAt` from every heartbeat so the page can reload when someone else saved.
 */
export function useDashboardPresence({
  dashboardId,
  enabled,
  onSaved,
}: {
  dashboardId: string;
  enabled: boolean;
  onSaved: (updatedAt: string) => void;
}) {
  const [editors, setEditors] = useState<PresentEditor[]>([]);
  const [locks, setLocks] = useState<WidgetLock[]>([]);
  const claims = useRef<string[]>([]);
  const queue = useRef(createSerialQueue());
  // Advances on every enable and cleanup. A heartbeat answered after its generation ended (even if
  // presence is enabled again meanwhile) cannot bring old editors or locks back.
  const generation = useRef(0);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  // One heartbeat at a time, so a claim never races an older heartbeat that releases it.
  const sync = useCallback(() => {
    const sent = generation.current;
    return queue.current(async () => {
      const result = await callApi<PresenceResponse>({
        action: 'syncPresence',
        dashboardId,
        claims: claims.current,
      });
      if (sent !== generation.current) return result;
      setEditors(result.editors);
      setLocks(result.locks);
      onSavedRef.current(result.updatedAt);
      return result;
    });
  }, [dashboardId]);

  useEffect(() => {
    if (!enabled) return;
    generation.current += 1;
    const beat = () => void sync().catch(() => undefined);
    beat();
    const timer = window.setInterval(beat, HEARTBEAT_MS);
    // Hidden tabs are throttled; a returning one catches up right away.
    const onVisible = () => {
      if (document.visibilityState === 'visible') beat();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      generation.current += 1;
      setEditors([]);
      setLocks([]);
      void queue
        .current(() => callApi({ action: 'syncPresence', dashboardId, claims: [], leave: true }))
        .catch(() => undefined);
    };
  }, [enabled, sync, dashboardId]);

  /** Holds exactly these widgets. Resolves with the ones someone else already holds. */
  const claim = useCallback(
    async (widgetIds: string[]) => {
      claims.current = widgetIds;
      if (!enabled) return [];
      try {
        return (await sync()).refused;
      } catch {
        return [];
      }
    },
    [enabled, sync],
  );

  return { editors, locks, claim };
}

function initials(name: string | null) {
  return (
    name
      ?.split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
  );
}

/** Other editors with this dashboard open, ringed in the colour that marks what they hold. */
export function PresentEditors({ editors }: { editors: PresentEditor[] }) {
  if (!editors.length) return null;
  const names = editors.map((editor) => editor.name ?? 'Editor').join(', ');
  return (
    <AvatarGroup role="group" aria-label={`Also editing: ${names}`} title={names}>
      {editors.slice(0, 4).map((editor) => (
        <Avatar
          key={editor.userId}
          size="sm"
          className="ring-2"
          style={{ '--tw-ring-color': editor.color } as React.CSSProperties}
        >
          <AvatarImage src={editor.imageUrl ?? undefined} alt="" />
          <AvatarFallback>{initials(editor.name)}</AvatarFallback>
        </Avatar>
      ))}
    </AvatarGroup>
  );
}
