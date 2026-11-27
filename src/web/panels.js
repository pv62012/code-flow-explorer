export function setupPanels() {
  const workspace = document.getElementById('workspace');
  const storageKey = 'code-flow:panels';
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(storageKey)) ?? {};
  } catch {
    // Layout still works when storage is unavailable.
  }

  const panels = new Map([
    ['explorer', { title: 'Explorer', defaultWidth: 248, min: 185, max: 475, sign: 1 }],
    ['inspector', { title: 'Inspector', defaultWidth: 324, min: 225, max: 650, sign: -1 }],
  ]);
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

  function store() {
    const data = Object.fromEntries([...panels].map(([id, { width, collapsed }]) => [id, { width, collapsed }]));
    try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch { /* Storage is optional. */ }
  }

  function update() {
    const available = workspace.clientWidth - 350 - 16;
    const widthOf = panel => panel.collapsed ? 44 : panel.width;
    for (const [id, panel] of panels) {
      const other = panels.get(id === 'explorer' ? 'inspector' : 'explorer');
      const max = clamp(available - (other.collapsed ? 44 : other.min), panel.min, panel.max);
      const width = clamp(available - widthOf(other), panel.min, max);
      const visibleWidth = Math.min(width, panel.width);
      workspace.style.setProperty('--' + id + '-width', (panel.collapsed ? 44 : visibleWidth) + 'px');
      panel.element.classList.toggle('collapsed', panel.collapsed);
      panel.content.hidden = panel.collapsed;
      panel.handle.hidden = panel.collapsed;
      panel.toggle.setAttribute('aria-expanded', String(!panel.collapsed));
      panel.toggle.setAttribute('aria-label', (panel.collapsed ? 'Open ' : 'Collapse ') + panel.title);
      panel.toggle.textContent = (panel.collapsed ? -panel.sign : panel.sign) === 1 ? '‹' : '›';
      panel.handle.setAttribute('aria-valuemin', String(panel.min));
      panel.handle.setAttribute('aria-valuemax', String(max));
      panel.handle.setAttribute('aria-valuenow', String(visibleWidth));
    }
  }

  function collapse(id, collapsed) {
    const panel = panels.get(id);
    panel.collapsed = collapsed;
    update();
    store();
  }

  for (const [id, panel] of panels) {
    panel.width = Number.isFinite(saved[id]?.width) ? clamp(saved[id].width, panel.min, panel.max) : panel.defaultWidth;
    panel.collapsed = saved[id]?.collapsed === true;
    panel.element = document.getElementById(id);
    panel.content = document.getElementById(id + '-content');
    panel.toggle = document.getElementById(id + '-toggle');
    panel.handle = document.getElementById(id + '-resize');
    panel.toggle.addEventListener('click', () => collapse(id, !panel.collapsed));

    function resize(width) {
      const max = Number(panel.handle.getAttribute('aria-valuemax'));
      panel.width = clamp(width, panel.min, max);
      const other = panels.get(id === 'explorer' ? 'inspector' : 'explorer');
      if (!other.collapsed) {
        const room = workspace.clientWidth - 350 - 16 - panel.width;
        if (other.width > room) other.width = Math.max(other.min, room);
      }
      update();
    }

    let drag;
    panel.handle.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      panel.handle.focus();
      panel.handle.setPointerCapture(event.pointerId);
      drag = { x: event.clientX, width: Number(panel.handle.getAttribute('aria-valuenow')) };
    });
    panel.handle.addEventListener('pointermove', event => {
      if (drag && panel.handle.hasPointerCapture(event.pointerId)) resize(drag.width + panel.sign * (event.clientX - drag.x));
    });
    panel.handle.addEventListener('lostpointercapture', () => {
      drag = undefined;
      store();
    });
    panel.handle.addEventListener('keydown', event => {
      const directions = { ArrowLeft: -1, ArrowRight: 1 };
      const direction = directions[event.key];
      if (direction === undefined && !['Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const width = Number(panel.handle.getAttribute('aria-valuenow'));
      resize(event.key === 'Home' ? panel.min : event.key === 'End' ? panel.max : width + direction * panel.sign * 16);
      store();
    });
  }
  new ResizeObserver(update).observe(workspace);
  update();

  return { open(id) { if (panels.get(id).collapsed) collapse(id, false); } };
}
