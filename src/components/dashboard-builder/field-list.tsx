import { useRef, useState, type ReactElement, type PointerEvent } from 'react';
import { browserAnalytics } from '#/analytics/browser';
import { cn } from '#/lib/utils';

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
  const press = useRef<{ id: number; x: number; y: number; from: number } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  if (children.length < 2) return children;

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
        if (to !== drag?.to) setDrag({ from: start.from, to });
      }}
      onPointerUp={(event) => {
        if (press.current?.id !== event.pointerId) return;
        if (drag) move(drag.from, destination(event, drag.from));
        press.current = null;
        setDrag(undefined);
      }}
      onLostPointerCapture={() => {
        press.current = null;
        setDrag(undefined);
      }}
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
              press.current = null;
              setDrag(undefined);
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
