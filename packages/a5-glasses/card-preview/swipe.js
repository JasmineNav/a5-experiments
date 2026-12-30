export function onCardSwipe(surface, advance) {
  let pointer;
  let lastWheel = -Infinity;
  let wheelDistance = 0;
  let wheelHandled = false;

  surface.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointerup', event => {
    if (pointer?.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer = undefined;
    if (Math.abs(dx) >= 35 && Math.abs(dx) > Math.abs(dy)) advance(dx < 0 ? 1 : -1);
  });
  surface.addEventListener('lostpointercapture', event => {
    if (pointer?.id === event.pointerId) pointer = undefined;
  });
  surface.addEventListener('wheel', event => {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    if (event.timeStamp - lastWheel > 180) {
      wheelDistance = 0;
      wheelHandled = false;
    }
    lastWheel = event.timeStamp;
    if (wheelHandled) return;
    const unit = [1, 16, surface.clientWidth][event.deltaMode] ?? 1;
    wheelDistance += event.deltaX * unit;
    if (Math.abs(wheelDistance) >= 35) {
      wheelHandled = true;
      advance(wheelDistance > 0 ? 1 : -1);
    }
  }, { passive: false });
}
