// Scroll only the table viewport while a column is held near its horizontal edges.
export function createColumnDragAutoScroll(getViewport, {
  requestFrame = callback => requestAnimationFrame(callback),
  cancelFrame = id => cancelAnimationFrame(id),
} = {}) {
  let frame = null, speed = 0, previousTime = null;
  const stop = () => {
    if (frame !== null) cancelFrame(frame);
    frame = null; speed = 0; previousTime = null;
  };
  const tick = time => {
    frame = null;
    const viewport = getViewport();
    if (!viewport || !speed) { stop(); return; }
    const elapsed = previousTime === null ? 16 : Math.min(32, Math.max(0, time - previousTime));
    previousTime = time;
    const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    viewport.scrollLeft = Math.max(0, Math.min(max, viewport.scrollLeft + speed * elapsed / 1000));
    frame = requestFrame(tick);
  };
  return {
    stop,
    update(clientX, clientY) {
      const viewport = getViewport();
      if (!viewport) { stop(); return; }
      const rect = viewport.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) { stop(); return; }
      const edge = Math.min(80, (rect.right - rect.left) / 4);
      if (edge <= 0) { stop(); return; }
      const left = clientX - rect.left, right = rect.right - clientX;
      speed = left < edge ? -900 * (1 - left / edge) : right < edge ? 900 * (1 - right / edge) : 0;
      if (!speed) { stop(); return; }
      if (frame === null) frame = requestFrame(tick);
    },
  };
}
