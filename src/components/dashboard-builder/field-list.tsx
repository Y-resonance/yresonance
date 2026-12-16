import { useEffect, useRef, useState, type ReactElement, type PointerEvent } from 'react';
import { browserAnalytics } from '#/analytics/browser';
import { cn } from '#/lib/utils';

// A visual copy can leave the scrolling inspector without moving the captured button.
function createPreview(pill: Element) {
  const { left, top, width, height } = pill.getBoundingClientRect();
  const preview = document.createElement('div');
  preview.inert = true;
  preview.className =
    'pointer-events-none fixed top-0 left-0 z-100 flex rounded-full bg-background shadow-md';
  preview.style.width = `${width}px`;
  preview.appendChild(pill.cloneNode(true));
  preview.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
  document.body.appendChild(preview);
  return {
    move(deltaX: number, deltaY: number, target?: Element) {
      // Stay under the pointer without covering the insertion line.
      const bounds = target?.getBoundingClientRect();
      let y = top + deltaY;
      if (bounds) y = deltaY > 0 ? Math.min(y, bounds.bottom - height) : Math.max(y, bounds.top);
      const dx = Math.max(0, Math.min(left + deltaX, window.innerWidth - width));
      const dy = Math.max(0, Math.min(y, window.innerHeight - height));
      preview.style.transform = `translate(${dx}px, ${dy}px)`;
    },
    remove() {
      preview.remove();
    },
  };
}

export function FieldList({
  label,
  children,
  onReorder,
}: {
  label: 'dimension' | 'metric';
  children: ReactElement[];
  onReorder: (order: number[]) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    from: number;
    pill: Element;
    preview?: ReturnType<typeof createPreview>;
  } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  useEffect(() => () => press.current?.preview?.remove(), []);
  if (children.length < 2) return children;

  function endDrag() {
    press.current?.preview?.remove();
    press.current = null;
    setDrag(undefined);
  }

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= children.length) return;
    const order = children.map((_, index) => index);
    order.splice(from, 1);
    order.splice(to, 0, from);
    browserAnalytics()?.capture('widget_field_reordered', { role: label, from, to });
    onReorder(order);
  }

  function destination(event: PointerEvent<HTMLDivElement>, from: number) {
    const list = event.currentTarget;
    const { left, right, top, bottom } = list.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < left || x > right || y < top || y > bottom) return -1;
    // The marker sits in the gap before an upward target or after a downward one.
    for (const [index, row] of Array.from(list.children).entries()) {
      const bounds = row.getBoundingClientRect();
      if (index < from && y <= bounds.bottom) return index;
      if (index > from && y < bounds.top) return index - 1;
    }
    return children.length - 1;
  }

  return (
    <div
      ref={listRef}
      className="-my-1 flex flex-col gap-1.5 py-1 [&_[data-field-pill]]:touch-none [&_[data-field-pill]]:select-none [&_[data-field-pill]]:cursor-grab [&_[data-field-pill]_button]:cursor-grab"
      onPointerMove={(event) => {
        const start = press.current;
        if (!start || start.id !== event.pointerId) return;
        if (!drag && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
        suppressClick.current = true;
        const to = destination(event, start.from);
        start.preview ??= createPreview(start.pill);
        start.preview.move(
          event.clientX - start.x,
          event.clientY - start.y,
          to === start.from ? undefined : event.currentTarget.children[to],
        );
        if (to !== drag?.to) setDrag({ from: start.from, to });
      }}
      onPointerUp={(event) => {
        if (press.current?.id !== event.pointerId) return;
        if (drag) move(drag.from, destination(event, drag.from));
        endDrag();
      }}
      onLostPointerCapture={endDrag}
      onClickCapture={(event) => {
        if (suppressClick.current && event.detail) {
          event.stopPropagation();
          event.preventDefault();
        }
        suppressClick.current = false;
      }}
    >
      {children.map((row, index) => (
        <div
          key={index}
          role="group"
          aria-label={`${label} ${index + 1}`}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          className={cn(
            'relative',
            drag?.from === index && 'opacity-50',
            drag?.to === index &&
              drag.from !== index &&
              'after:absolute after:inset-x-0 after:h-0.5 after:bg-primary',
            drag && drag.from < index ? 'after:-bottom-1' : 'after:-top-1',
          )}
          onPointerDownCapture={(event) => {
            suppressClick.current = false;
            if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element))
              return;
            const pill = event.target.closest('[data-field-pill]');
            if (!pill) return;
            // Keep the select closed on mouse-down. A short press still delivers its native click.
            event.preventDefault();
            event.stopPropagation();
            const target = event.target.closest('button') ?? pill;
            const button = pill.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
            target.setPointerCapture(event.pointerId);
            (target instanceof HTMLButtonElement ? target : button)?.focus({ preventScroll: true });
            press.current = {
              pill,
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              from: index,
            };
          }}
          onKeyDownCapture={(event) => {
            if (event.key === 'Escape' && press.current) {
              event.preventDefault();
              suppressClick.current = true;
              endDrag();
              return;
            }
            if (
              press.current ||
              !event.altKey ||
              (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
            )
              return;
            if (!(event.target instanceof Element) || !event.target.closest('[data-field-pill]'))
              return;
            event.preventDefault();
            event.stopPropagation();
            const to = index + (event.key === 'ArrowUp' ? -1 : 1);
            move(index, to);
            requestAnimationFrame(() =>
              listRef.current?.children[to]
                ?.querySelector<HTMLButtonElement>(
                  '[data-field-pill] button[aria-haspopup="dialog"]',
                )
                ?.focus(),
            );
          }}
        >
          {row}
        </div>
      ))}
    </div>
  );
}
