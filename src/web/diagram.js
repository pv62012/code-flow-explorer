const svgNamespace = 'http://www.w3.org/2000/svg';
let diagramId = 0;

function svg(tag, attributes = {}) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

class ConnectionDiagram extends HTMLElement {
  connectedCallback() {
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this);
    for (const card of this.querySelectorAll('.card')) this.observer.observe(card);
    this.layout();
  }

  disconnectedCallback() {
    this.observer?.disconnect();
  }

  layout() {
    if (!this.wires) return;
    const area = this.getBoundingClientRect();
    const horizontal = getComputedStyle(this).getPropertyValue('--wire-axis').trim() !== 'vertical';
    for (const wire of this.wires) {
      const a = wire.from.getBoundingClientRect();
      const b = wire.to.getBoundingClientRect();
      const ax = a.left + a.width / 2 - area.left - this.clientLeft;
      const ay = a.top + a.height / 2 - area.top - this.clientTop;
      const bx = b.left + b.width / 2 - area.left - this.clientLeft;
      const by = b.top + b.height / 2 - area.top - this.clientTop;
      const direction = Math.sign(horizontal ? bx - ax : by - ay) || 1;
      const x1 = ax + (horizontal ? direction * a.width / 2 : 0);
      const y1 = ay + (horizontal ? 0 : direction * a.height / 2);
      const x2 = bx - (horizontal ? direction * b.width / 2 : 0);
      const y2 = by - (horizontal ? 0 : direction * b.height / 2);
      const bend = (horizontal ? x2 - x1 : y2 - y1) * .5;
      const arch = Math.abs(y1 - y2) < 6 ? Math.min(15, Math.abs(bend)) : 0;
      const path = horizontal
        ? `M ${x1} ${y1} C ${x1 + bend} ${y1 - arch}, ${x2 - bend} ${y2 - arch}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}`;
      wire.track.setAttribute('d', path);
      wire.hit.setAttribute('d', path);
    }
  }
}
customElements.define('connection-diagram', ConnectionDiagram);

export function connectDiagram(canvas, connections) {
  if (!connections.length) return;
  const layer = svg('svg', { class: 'wires', 'aria-label': 'Connections' });
  const arrowId = 'connection-arrow-' + ++diagramId;
  const arrow = svg('marker', { id: arrowId, viewBox: '0 0 9 9', refX: 9, refY: 4.5,
    markerWidth: 9, markerHeight: 9, markerUnits: 'userSpaceOnUse', orient: 'auto' });
  arrow.append(svg('path', { d: 'M 0 0 L 9 4.5 L 0 9 Z', fill: 'context-stroke' }));
  const defs = svg('defs');
  defs.append(arrow);
  layer.append(defs);
  const preview = document.createElement('div');
  preview.className = 'connection-preview';
  preview.setAttribute('role', 'status');
  preview.hidden = true;
  let active;
  canvas.wires = connections.map(connection => {
    const { from, to, edge, label, purpose, activate } = connection;
    const name = from.querySelector('strong').textContent + ' → ' + to.querySelector('strong').textContent;
    const control = svg('g', { role: 'button', tabindex: '0', 'aria-label': label + ': ' + name, 'aria-pressed': 'false' });
    control.classList.add('wire');
    control.dataset.edge = edge.id;
    const track = svg('path', { class: 'wire-track', 'marker-end': 'url(#' + arrowId + ')' });
    const hit = svg('path', { class: 'wire-hit' });
    control.append(track, hit);
    layer.append(control);

    function show() {
      active = control;
      const heading = document.createElement('strong');
      heading.textContent = name;
      const text = document.createElement('span');
      text.textContent = purpose ?? label;
      preview.replaceChildren(heading, text);
      preview.hidden = false;
      from.classList.add('edge-preview');
      to.classList.add('edge-preview');
    }

    function hide() {
      from.classList.remove('edge-preview');
      to.classList.remove('edge-preview');
      if (active === control) preview.hidden = true;
    }
    control.addEventListener('pointerenter', show);
    control.addEventListener('pointerleave', hide);
    control.addEventListener('focus', show);
    control.addEventListener('blur', hide);
    control.addEventListener('click', activate);
    control.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      activate();
    });
    return { from, to, track, hit };
  });
  canvas.append(layer, preview);
}
