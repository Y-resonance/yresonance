import { browserAnalytics } from '#/analytics/browser';
import Matter from 'matter-js';

const { Engine, Bodies, Body, Composite, Events, Sleeping, Vector } = Matter;
const heroObstacle = 2;
const timestep = 1000 / 60;

// Scroll reveals translate the headings while they enter. Use their resting
// positions so a chart never settles across the first line of text.
function pageTop(element: HTMLElement) {
  let top = 0;
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.offsetParent as HTMLElement | null
  ) {
    top += node.offsetTop;
  }
  return top;
}

export function startChartPhysics(layer: HTMLDivElement) {
  const hero = layer.closest('section')!;
  const stage = hero.querySelector<HTMLElement>('[data-chart-stage]')!;
  const main = hero.closest('main')!;
  const report = main.querySelector<HTMLElement>('[data-chart-floor]')!;
  const headings = main.querySelectorAll<HTMLElement>('#agent-tools h2, #reports h2');
  const engine = Engine.create({ enableSleeping: true, gravity: { x: 0, y: 0, scale: 0.001 } });
  const events = new AbortController();
  const { signal } = events;
  let frame = 0,
    previous = 0,
    elapsed = 0;
  let falling = false;
  let released = false;
  let gutter = 0;
  let deckTop = 0;
  let remainingMs = 0;
  let drag: { body: Matter.Body; target: Matter.Vector; offset: Matter.Vector } | undefined;
  let impact: Animation | undefined;

  // Keep the original SVG layout as the spring anchors. Only transforms change per frame.
  const elements = Array.from(layer.querySelectorAll('svg'));
  let marks: { element: SVGSVGElement; body: Matter.Body; home: Matter.Vector; angle: number }[] =
    [];
  for (const [index, element] of elements.entries()) {
    element.style.pointerEvents = 'auto';
    element.style.cursor = 'grab';
    element.addEventListener(
      'pointerdown',
      (event) => {
        if (event.pointerType === 'touch' || event.button !== 0 || drag) return;
        const held = marks[index]?.body;
        if (!held) return;
        event.preventDefault();
        element.setPointerCapture(event.pointerId);
        element.style.cursor = 'grabbing';
        const target = { x: event.pageX, y: event.pageY };
        browserAnalytics()?.capture('landing_chart_grabbed', { falling });
        drag = { body: held, target, offset: Vector.sub(held.position, target) };
        Sleeping.set(held, false);
        wake();
      },
      { signal },
    );
    element.addEventListener(
      'pointermove',
      (event) => {
        if (drag && element.hasPointerCapture(event.pointerId))
          drag.target = { x: event.pageX, y: event.pageY };
      },
      { signal },
    );
    element.addEventListener(
      'lostpointercapture',
      () => {
        element.style.cursor = 'grab';
        drag = undefined;
        wake();
      },
      { signal },
    );
  }
  function layout() {
    drag = undefined;
    impact?.cancel();
    Composite.clear(engine.world, false);
    Engine.clear(engine);
    const width = document.documentElement.clientWidth;
    const floor = pageTop(report);
    const wall = (x: number, y: number, w: number, h: number) =>
      Bodies.rectangle(x, y, w, h, { isStatic: true });
    const deckRect = stage.firstElementChild!.getBoundingClientRect();
    gutter = deckRect.left;
    deckTop = deckRect.top + scrollY;
    const deck = wall(width / 2, deckTop + 40, deckRect.width, 80);
    deck.label = 'dashboard';
    deck.collisionFilter.category = heroObstacle;
    Composite.add(engine.world, [
      deck,
      wall(-50, floor / 2, 100, floor + 200),
      wall(width + 50, floor / 2, 100, floor + 200),
      wall(width / 2, -50, width, 100),
      wall(width / 2, floor + 50, width, 100),
    ]);
    for (const node of hero.querySelectorAll('h1,button:not([data-chart-stage] *)')) {
      const rect = node.getBoundingClientRect();
      if (!rect.width) continue;
      const block = wall(
        rect.left + rect.width / 2,
        rect.top + scrollY + rect.height / 2,
        rect.width,
        rect.height,
      );
      block.collisionFilter.category = heroObstacle;
      Composite.add(engine.world, block);
    }
    for (const heading of headings) {
      const rect = heading.getBoundingClientRect();
      const right = Math.max(rect.right, heading.nextElementSibling!.getBoundingClientRect().right);
      Composite.add(engine.world, wall(right / 2, pageTop(heading) + 32, right, 80));
    }
    marks = elements.map((el) => {
      el.style.translate = el.style.transform = '';
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2,
        y = rect.top + scrollY + rect.height / 2;
      const { width: w, height: h } = el.getBBox();
      const scale = el.clientWidth / el.viewBox.baseVal.width;
      const options = {
        restitution: 0.64,
        friction: 0.32,
        frictionAir: 0.018,
        angle: (parseFloat(getComputedStyle(el).rotate) * Math.PI) / 180,
      };
      const body = el.hasAttribute('data-round')
        ? Bodies.circle(x, y, el.clientWidth * 0.46, options)
        : Bodies.rectangle(x, y, w * scale, h * scale, { ...options, chamfer: { radius: 6 } });
      body.collisionFilter.mask = 0;
      Composite.add(engine.world, body);
      return { element: el, body, home: { x, y }, angle: options.angle };
    });
    engine.gravity.y = 0;
    falling = false;
    released = false;
    updateScroll();
  }
  Events.on(engine, 'collisionStart', ({ pairs }) => {
    for (const { bodyA, bodyB } of pairs) {
      const hit = bodyA.label === 'dashboard' ? bodyB : bodyB.label === 'dashboard' ? bodyA : null;
      if (!hit || hit.speed < 4) continue;
      const lean = (hit.position.x / innerWidth - 0.5) * Math.min(1.6, hit.speed * 0.11);
      impact?.cancel();
      impact = stage.animate(
        [
          { transform: 'none' },
          { transform: `translateY(5px) rotate(${lean}deg)` },
          { transform: `rotate(${-lean * 0.35}deg)` },
          { transform: 'none' },
        ],
        { duration: 480, easing: 'ease-out' },
      );
    }
  });
  function updateScroll() {
    // A small scroll releases the marks. At the top, disable contacts so
    // they can pass through the headline on the way back to their anchors.
    const next = scrollY >= 24;
    if (next !== falling) {
      falling = next;
      released = false;
      engine.gravity.y = falling ? 1.55 : 0;
      for (const { body, home } of marks) {
        Sleeping.set(body, false);
        body.collisionFilter.mask = falling ? 0xffffffff : 0;
        if (falling) {
          const direction = home.x < innerWidth / 2 ? 1 : -1;
          Body.setVelocity(body, { x: direction * (2 + Math.random() * 4), y: -2 });
          Body.setAngularVelocity(body, direction * (0.045 + Math.random() * 0.09));
        }
      }
      wake();
    }
    // A second nudge sends two marks over the edges. When the dashboard
    // fills the screen they fall in front of it instead of getting wedged.
    if (!falling || released || scrollY < 180) return;
    released = true;
    for (const { body, element, home } of marks) {
      if (!element.hasAttribute('data-travels') || body === drag?.body) continue;
      const direction = home.x < innerWidth / 2 ? -1 : 1;
      const fits = gutter > element.clientWidth + 4;
      if (!fits) body.collisionFilter.mask = 0xffffffff ^ heroObstacle;
      Sleeping.set(body, false);
      Body.setVelocity(body, { x: direction * (fits ? 12 : 4), y: -5 });
      Body.setAngularVelocity(body, direction * 0.18);
    }
    wake();
  }
  function tick() {
    for (const { body, home, angle: rest } of marks) {
      const held = drag?.body === body;
      if (falling && !held) {
        // Keep the donut rolling over the lip even if it bounced off the side wall.
        if (released && body.circleRadius && body.position.y < deckTop && body.velocity.x < 6) {
          Body.applyForce(body, body.position, { x: body.mass * 0.001, y: 0 });
        }
        continue;
      }
      Sleeping.set(body, false);
      const target = held && drag ? Vector.add(drag.target, drag.offset) : home;
      const delta = Vector.sub(target, body.position);
      const speed = Vector.add(
        Vector.mult(body.velocity, held ? 0.56 : 0.78),
        Vector.mult(delta, held ? 0.26 : 0.045),
      );
      Body.setVelocity(
        body,
        Vector.magnitude(speed) > 32 ? Vector.mult(Vector.normalise(speed), 32) : speed,
      );
      const angle = body.angle - rest;
      Body.setAngularVelocity(
        body,
        held
          ? speed.x * 0.01
          : body.angularVelocity * 0.78 - Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.045,
      );
    }
    Engine.update(engine, timestep);
  }
  function draw(now: number) {
    elapsed += Math.min(now - previous, 50);
    previous = now;
    while (elapsed >= timestep) {
      tick();
      elapsed -= timestep;
      // Background tabs can suspend frames. Only simulated time counts toward the cutoff.
      remainingMs -= timestep;
    }
    let active = !!drag;
    for (const { element, body, home, angle: rest } of marks) {
      const delta = Vector.sub(body.position, home);
      const angle = body.angle - rest;
      element.style.translate = `${delta.x}px ${delta.y}px`;
      element.style.transform = `rotate(${angle}rad)`;
      if (
        falling
          ? !body.isSleeping
          : Vector.magnitude(delta) > 0.25 ||
            body.speed > 0.1 ||
            Math.abs(Math.sin(angle / 2)) > 0.002 ||
            body.angularSpeed > 0.002
      )
        active = true;
    }
    // A spinning ring can stay awake long after it looks stationary.
    frame = active && (drag || remainingMs > 0) ? requestAnimationFrame(draw) : 0;
    if (!active && !falling)
      for (const { element } of marks) element.style.translate = element.style.transform = '';
  }
  function wake() {
    remainingMs = 7000;
    if (frame) return;
    previous = performance.now();
    frame = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(layout);
  observer.observe(layer);
  observer.observe(stage);
  window.addEventListener('scroll', updateScroll, { passive: true, signal });
  return () => {
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    impact?.cancel();
    for (const element of elements) element.removeAttribute('style');
  };
}
