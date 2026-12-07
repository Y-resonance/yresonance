// Distance from the screen edge where scrolling starts, and the top speed in pixels per second,
// reached at the edge itself or beyond it.
const EDGE_ZONE = 64;
const MAX_SPEED = 900;

/**
 * Scrolls the window while a builder drag or resize holds the pointer near the top or bottom of
 * the screen, and keeps the widget following the page. Returns the function that stops it.
 *
 * react-grid-layout only edge-scrolls overflow containers, never the window, and its handlers only
 * run on pointer moves, so every scroll replays the last pointer position as a mousemove. A north
 * resize handle measures the pointer against itself and moves with the page, so it never sees the
 * scroll: for it (`shiftByScroll`) every move is shifted by the distance scrolled since the start.
 * `top` returns where the screen's usable area starts, below the pinned header and toolbar. It is
 * read every frame, because the toolbar only pins once the page has scrolled.
 */
export function followGestureWithScroll({
  top,
  shiftByScroll,
}: {
  top: () => number;
  shiftByScroll: boolean;
}) {
  const startScrollY = window.scrollY;
  let pointer: { x: number; y: number } | undefined;
  let frame = 0;
  let lastFrame: number | undefined;

  function replay() {
    if (!pointer) return;
    const shift = shiftByScroll ? window.scrollY - startScrollY : 0;
    document.dispatchEvent(
      new MouseEvent('mousemove', {
        clientX: pointer.x,
        clientY: pointer.y + shift,
        bubbles: true,
        cancelable: true,
        view: window,
        buttons: 1,
      }),
    );
  }

  // Runs before the grid's own listeners on the document. Replayed moves are not trusted.
  function onMove(event: MouseEvent) {
    if (!event.isTrusted) return;
    pointer = { x: event.clientX, y: event.clientY };
    if (shiftByScroll && window.scrollY !== startScrollY) {
      event.stopImmediatePropagation();
      replay();
    }
  }

  // Time based, so the speed does not depend on the display's frame rate.
  function step(time: number) {
    const elapsed = lastFrame === undefined ? 0 : Math.min(time - lastFrame, 50);
    lastFrame = time;
    if (pointer) {
      const distance = (depth: number) =>
        Math.ceil((MAX_SPEED * Math.min(1, depth / EDGE_ZONE) * elapsed) / 1000);
      const belowZone = pointer.y - (window.innerHeight - EDGE_ZONE);
      const aboveZone = top() + EDGE_ZONE - pointer.y;
      if (belowZone > 0) window.scrollBy(0, distance(belowZone));
      else if (aboveZone > 0) window.scrollBy(0, -distance(aboveZone));
    }
    frame = requestAnimationFrame(step);
  }

  // Scrolling with the button held would otherwise select the text of widgets passing underneath.
  const userSelect = document.body.style.userSelect;
  document.body.style.userSelect = 'none';
  window.getSelection()?.removeAllRanges();
  window.addEventListener('mousemove', onMove, { capture: true });
  // Also covers wheel scrolling mid-gesture.
  window.addEventListener('scroll', replay);
  frame = requestAnimationFrame(step);
  return () => {
    document.body.style.userSelect = userSelect;
    cancelAnimationFrame(frame);
    window.removeEventListener('mousemove', onMove, { capture: true });
    window.removeEventListener('scroll', replay);
  };
}
