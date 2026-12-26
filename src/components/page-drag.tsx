import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { GripVertical } from 'lucide-react';
import { pagePath, subtree } from '#/domain/dashboard-pages';
import type { DashboardPage as Page } from '#/domain/schema';

type Drag = { page: Page; list: HTMLElement; x: number; y: number; startX: number; startY: number };
type Target = {
  id: string;
  parentId?: string;
  position?: number;
  line?: { left: number; top: number };
};

function destination(pages: Page[], drag: Drag): Target | undefined {
  const { page, list, x, y, startX } = drag;
  const viewport = list.closest('[data-sidebar="content"]')?.getBoundingClientRect();
  if (!viewport || y < viewport.top || y >= viewport.bottom) return;
  const bounds = list.getBoundingClientRect();
  if (x < bounds.left - 8 || x > bounds.right) return;
  const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-page-row]'));
  const row = rows.find((item) => {
    const rect = item.getBoundingClientRect();
    return y >= rect.top && y < rect.bottom;
  });
  const target = pages.find((item) => item.id === row?.dataset.pageRow);
  if (!row || !target) return;
  const rect = row.getBoundingClientRect();
  const fraction = (y - rect.top) / rect.height;
  const path = pagePath(pages, target.id);
  // Each indent dragged left promotes the drop to just after the corresponding ancestor.
  const levels = Math.min(path.length - 1, Math.max(0, Math.floor((startX - x) / 16)));
  const anchor = path[path.length - 1 - levels]!;
  if (subtree(pages, page).includes(anchor)) return;
  if (!levels && fraction > 0.25 && fraction < 0.75) return { id: target.id, parentId: target.id };
  const after = levels > 0 || fraction >= 0.75;
  const siblings = pages.filter((item) => item !== page && item.parentId === anchor.parentId);
  // Draw the line after all visible descendants when moving below a branch.
  const branch = new Set(subtree(pages, anchor).map((item) => item.id));
  const visible = rows.filter((item) => branch.has(item.dataset.pageRow!));
  const edge = (after ? visible.at(-1)! : visible[0]!).getBoundingClientRect();
  return {
    id: anchor.id,
    parentId: anchor.parentId,
    position: siblings.indexOf(anchor) + Number(after),
    line: {
      left: Math.min(6, path.length - 1 - levels) * 16,
      top: (after ? edge.bottom : edge.top) - bounds.top,
    },
  };
}

export function usePageDrag(
  pages: Page[],
  locked: boolean,
  move: (page: Page, parentId?: string, position?: number) => void,
  expand: (id: string) => void,
) {
  const moved = useRef(false);
  const pointer = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag>();
  const [target, setTarget] = useState<Target>();
  function cancel() {
    pointer.current = null;
    setDrag(undefined);
    setTarget(undefined);
  }
  useEffect(() => {
    if (!drag) return;
    if (locked || !pages.includes(drag.page)) {
      cancel();
      return;
    }
    const scroller = drag.list.closest<HTMLElement>('[data-sidebar="content"]')!;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    let frame: number;
    function scroll() {
      const current = pointer.current;
      if (!current) return;
      const { top, bottom } = scroller.getBoundingClientRect();
      const speed =
        Math.min(12, Math.max(0, current.y - bottom + 36)) -
        Math.min(12, Math.max(0, top + 36 - current.y));
      const before = scroller.scrollTop;
      scroller.scrollTop += speed;
      if (before !== scroller.scrollTop) setTarget(destination(pages, current));
      frame = requestAnimationFrame(scroll);
    }
    scroll();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
    };
  }, [drag, locked, pages]);
  const hover = target && !target.line ? target.id : undefined;
  useEffect(() => {
    if (!hover) return;
    const timer = setTimeout(() => expand(hover), 550);
    return () => clearTimeout(timer);
  }, [hover, expand]);
  function handle(page: Page) {
    return (
      <button
        type="button"
        aria-label={`Move ${page.name}`}
        disabled={locked}
        title="Drag to move or click for page actions"
        className="flex h-8 w-5 shrink-0 touch-none cursor-grab items-center justify-center rounded text-muted-foreground hover:text-foreground active:cursor-grabbing group-data-[collapsible=icon]:hidden md:opacity-0 md:group-hover/menu-item:opacity-100 md:focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100"
        onClick={(event) => {
          if (!moved.current || event.detail === 0)
            event.currentTarget.parentElement
              ?.querySelector<HTMLButtonElement>('[data-sidebar="menu-action"]')
              ?.click();
        }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          moved.current = false;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer.current = {
            page,
            list: event.currentTarget.closest('ul')!,
            x: event.clientX,
            y: event.clientY,
            startX: event.clientX,
            startY: event.clientY,
          };
        }}
        onPointerMove={(event: PointerEvent) => {
          const current = pointer.current;
          if (!current || current.page !== page || !event.isPrimary) return;
          current.x = event.clientX;
          current.y = event.clientY;
          if (
            !moved.current &&
            Math.hypot(current.x - current.startX, current.y - current.startY) < 5
          )
            return;
          moved.current = true;
          setDrag(current);
          setTarget(destination(pages, current));
        }}
        onPointerUp={(event) => {
          const current = pointer.current;
          if (!event.isPrimary) return;
          if (current && moved.current && !locked && pages.includes(current.page)) {
            const drop = destination(pages, { ...current, x: event.clientX, y: event.clientY });
            if (drop) {
              if (drop.parentId) expand(drop.parentId);
              move(current.page, drop.parentId, drop.position);
            }
          }
          cancel();
        }}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
      >
        <GripVertical className="size-4" />
      </button>
    );
  }
  return { handle, dragging: drag?.page.id, hover, line: target?.line };
}
