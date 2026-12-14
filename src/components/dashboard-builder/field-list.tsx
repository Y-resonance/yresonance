import { useRef, useState, type ReactElement, type PointerEvent } from 'react';
import { GripVerticalIcon } from 'lucide-react';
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
  const handles = useRef<(HTMLButtonElement | null)[]>([]);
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
      className="-my-1 flex flex-col gap-1.5 py-1"
      onPointerMove={(event) => {
        if (!drag || !event.isPrimary) return;
        const to = destination(event, drag.from);
        if (to !== drag.to) setDrag({ from: drag.from, to });
      }}
      onPointerUp={(event) => {
        if (!event.isPrimary) return;
        if (drag) move(drag.from, destination(event, drag.from));
        setDrag(undefined);
      }}
      onLostPointerCapture={() => setDrag(undefined)}
    >
      {children.map((row, index) => (
        <div
          key={index}
          className={cn(
            'group/row relative pl-4',
            drag?.from === index && 'opacity-50',
            drag?.to === index &&
              drag.from !== index &&
              'after:absolute after:inset-x-0 after:h-0.5 after:bg-primary',
            drag && drag.from < index ? 'after:-bottom-1' : 'after:-top-1',
          )}
        >
          <button
            ref={(button) => {
              handles.current[index] = button;
            }}
            type="button"
            aria-label={`Reorder ${label} ${index + 1}`}
            title="Drag or use the up and down arrow keys to reorder"
            className="absolute left-0 top-0 flex h-8 w-4 cursor-grab touch-none items-center text-muted-foreground active:cursor-grabbing pointer-fine:opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ from: index, to: index });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && drag) {
                event.preventDefault();
                setDrag(undefined);
              }
              if (drag || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
              event.preventDefault();
              const to = index + (event.key === 'ArrowUp' ? -1 : 1);
              move(index, to);
              handles.current[to]?.focus();
            }}
          >
            <GripVerticalIcon className="size-3.5" />
          </button>
          {row}
        </div>
      ))}
    </div>
  );
}
