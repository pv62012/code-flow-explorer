import { setupPanels } from '/panels.js';
import { connectDiagram } from '/diagram.js';

const get = id => document.getElementById(id);
const search = get('search');
const kind = get('kind');
const results = get('results');
const map = get('map');
const inspector = get('inspector-content');
const panels = setupPanels();
const compact = matchMedia('(max-width: 850px)');
const number = new Intl.NumberFormat();

const theme = get('theme');
const themeKey = 'code-flow:theme';
const applyTheme = () => {
  if (theme.value === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme.value;
};
try {
  const savedTheme = localStorage.getItem(themeKey);
  if (savedTheme === 'light' || savedTheme === 'dark') theme.value = savedTheme;
} catch { /* The system theme is available without storage. */ }
applyTheme();
theme.addEventListener('change', () => {
  applyTheme();
  try { localStorage.setItem(themeKey, theme.value); } catch { /* The choice still applies to this tab. */ }
});

let overview;
let currentNode;
let selectedEdge;
let navigation = 0;
let inspection = 0;
let searchVersion = 0;
let searchRequest = 0;
let searchTimer;

function el(tag, value, className) {
  const item = document.createElement(tag);
  if (value !== undefined) item.textContent = value;
  if (className) item.className = className;
  return item;
}

function button(text, action, className) {
  const item = el('button', text, className);
  item.type = 'button';
  item.addEventListener('click', action);
  return item;
}

async function request(resource, params = {}) {
  const response = await fetch('/api/' + resource + '?' + new URLSearchParams(params));
  if (!response.ok) throw new Error('Could not load this part of the index. Try again.');
  return response.json();
}

function navigationButton(label, action) {
  return button(label, action, 'quiet');
}

function paging(data, load, noun) {
  const controls = el('div', undefined, 'paging');
  const from = data.page * data.size + 1;
  const to = from + data.items.length - 1;
  controls.append(el('span', number.format(from) + '–' + number.format(to) + ' of ' + number.format(data.total) + ' ' + noun));
  if (data.total > data.size) {
    const move = (label, delta, disabled) => {
      const control = navigationButton(label, () => load(data.page + delta, delta));
      control.disabled = disabled;
      control.setAttribute('aria-label', label + ' ' + noun);
      return control;
    };
    controls.append(move('Previous', -1, data.page === 0), move('Next', 1, to >= data.total));
  }
  return controls;
}

function loadInto(container, resource, params, render) {
  let revision = 0;
  async function load(page = 0, direction = 0) {
    const version = ++revision;
    container.setAttribute('aria-busy', 'true');
    try {
      const data = await request(resource, { ...params, page });
      if (version !== revision) return;
      container.replaceChildren(render(data, load));
      if (direction) {
        const target = container.querySelector(direction > 0 ? '.paging button:last-child:not(:disabled)' : '.paging button:not(:disabled)');
        (target ?? container.querySelector('button:not(:disabled)'))?.focus();
      }
    } catch (error) {
      if (version === revision) container.replaceChildren(el('p', error.message, 'error'), button('Retry', () => load(page)));
    } finally {
      if (version === revision) container.setAttribute('aria-busy', 'false');
    }
  }
  load();
}

function card(item, action, className) {
  const control = button(undefined, action, 'card ' + className);
  control.dataset.node = item.id;
  control.append(el('span', item.kind, 'type'), el('strong', item.name));
  if (item.count !== undefined) {
    control.append(el('small', number.format(item.count) + (item.count === 1 ? ' indexed item' : ' indexed items')));
  }
  return control;
}

function nodeRow(node) {
  const control = button(undefined, () => openNode(node.id), 'result');
  control.append(el('strong', node.name), el('small', node.kind + ' · ' + node.path));
  if (node.matchedText) control.append(el('small', 'Matches “' + node.matchedText + '”', 'search-match'));
  control.setAttribute('aria-current', String(currentNode?.id === node.id));
  control.dataset.result = node.id;
  return control;
}

function matchResults(data, load) {
  const contents = document.createDocumentFragment();
  if (!data.total) contents.append(el('p', 'No indexed items match your search.', 'muted'));
  for (const item of data.items) contents.append(nodeRow(item));
  if (data.total) contents.append(paging(data, load, 'results'));
  return contents;
}

function scheduleSearch(immediate = false) {
  clearTimeout(searchTimer);
  const version = ++searchVersion;
  results.setAttribute('aria-busy', 'false');
  results.replaceChildren();
  if (!search.value.trim() && !kind.value) return;

  async function load(page = 0, direction = 0) {
    if (version !== searchVersion) return;
    const revision = ++searchRequest;
    const isCurrent = () => version === searchVersion && revision === searchRequest;
    results.setAttribute('aria-busy', 'true');
    try {
      const data = await request('search', { q: search.value, kind: kind.value, page });
      if (!isCurrent()) return;
      results.replaceChildren(matchResults(data, load));
      if (direction) results.querySelector('.result')?.focus();
    } catch (error) {
      if (isCurrent()) results.replaceChildren(el('p', error.message, 'error'), button('Retry', () => load(page)));
    } finally {
      if (isCurrent()) results.setAttribute('aria-busy', 'false');
    }
  }
  searchTimer = setTimeout(load, immediate ? 0 : 120);
}

function breadcrumbs(trail, name) {
  const nav = get('breadcrumbs');
  const steps = [{ id: 'project', name: 'Project' }, ...trail];
  const list = el('ol');
  for (const [index, step] of steps.entries()) {
    const row = el('li');
    if (!name && index === steps.length - 1) row.append(el('span', step.name));
    else row.append(navigationButton(step.name, () => openGroup(step.id)));
    list.append(row);
  }
  if (name) {
    const row = el('li');
    row.append(el('span', name));
    list.append(row);
  }
  nav.replaceChildren(list);
}

function title(text, secondary) {
  const heading = el('h2', text);
  heading.tabIndex = -1;
  const header = el('header', undefined, 'map-heading');
  header.append(heading);
  if (secondary) header.append(el('p', secondary, 'muted'));
  return header;
}

function wire(edge, from, to) {
  const label = edge.relation === 'matches HTTP method and path' ? 'Matches route' : edge.relation;
  return { edge, from, to, label, purpose: meanings[edge.relation],
    activate: () => openEdge(edge.id, { fromId: from.dataset.node, toId: to.dataset.node }) };
}

function refreshHighlights() {
  const ends = selectedEdge ? new Set([selectedEdge.fromId, selectedEdge.toId]) : new Set();
  for (const node of map.querySelectorAll('[data-node]')) node.classList.toggle('edge-end', ends.has(node.dataset.node));
  for (const edge of map.querySelectorAll('[data-edge]')) edge.setAttribute('aria-pressed', String(edge.dataset.edge === selectedEdge?.id));
}

function groupLayer(data, loadPage) {
  const list = el('div', undefined, 'group-layer');
  const items = data.children.items;
  const chain = items.slice(0, -1).map((item, index) => data.links.find(link => link.from.id === item.id && link.to.id === items[index + 1].id));
  const continuous = items.length > 1 && items.length <= 3 && chain.every(Boolean) && data.links.length === chain.length;

  const groupCard = group => {
    const control = card(group, () => openGroup(group.id), 'group-card');
    if (group.kind === 'Database') control.classList.add('data-card');
    return control;
  };

  if (continuous) {
    const canvas = el('connection-diagram', undefined, 'pipeline');
    const cards = items.map(groupCard);
    canvas.append(...cards);
    connectDiagram(canvas, chain.map((edge, index) => wire(edge, cards[index], cards[index + 1])));
    list.append(canvas);
  } else {
    const tiles = el('div', undefined, 'group-tiles');
    for (const item of items) tiles.append(groupCard(item));
    list.append(tiles);
    const visible = data.links.slice(0, 6);
    if (visible.length) {
      const routes = el('div', undefined, 'group-routes');
      for (const link of visible) routes.append(groupRoute(link));
      list.append(routes);
    }
  }
  if (data.children.total > data.children.size) list.append(paging(data.children, loadPage, 'groups'));
  if (data.connectionCount > (continuous ? data.links.length : Math.min(data.links.length, 6))) {
    const links = el('div');
    const reveal = button('Browse all ' + number.format(data.connectionCount) + ' connections', () => {
      reveal.remove();
      loadInto(links, 'group-links', { id: data.id }, (page, load) => {
        const content = document.createDocumentFragment();
        for (const link of page.items) content.append(groupRoute(link));
        content.append(paging(page, load, 'connections'));
        return content;
      });
    }, 'quiet');
    list.append(reveal, links);
  }
  return list;
}

function groupRoute(link) {
  return connectedPair(link, id => openGroup(id));
}

function connectedPair(link, select) {
  const canvas = el('connection-diagram', undefined, 'connected-pair');
  const from = card(link.from, () => select(link.from.id), 'route-node');
  const to = card(link.to, () => select(link.to.id), 'route-node');
  canvas.append(from, to);
  connectDiagram(canvas, [wire(link, from, to)]);
  return canvas;
}

function sectionHeading(label, count) {
  const heading = el('h3', label);
  heading.append(el('span', number.format(count), 'section-count'));
  return heading;
}

async function openGroup(id, page = 0, focus = true) {
  const version = ++navigation;
  try {
    const data = id === 'project' && page === 0 ? overview : await request('group', { id, page });
    if (version !== navigation) return;
    currentNode = undefined;
    selectedEdge = undefined;
    inspection++;
    breadcrumbs(data.trail);
    map.replaceChildren(title(data.name, id === 'project' ? 'Select a card to explore it. Hover over a line to preview it, or click for details.' : undefined));

    if (id !== 'project') {
      const root = data.trail[0];
      const top = el('nav', undefined, 'project-context');
      top.setAttribute('aria-label', 'Top-level project groups');
      for (const group of overview.children.items) {
        const control = navigationButton(group.name, () => openGroup(group.id));
        control.setAttribute('aria-current', String(group.id === root.id));
        top.append(control);
      }
      map.append(top);
    }

    if (data.children.items.length) map.append(groupLayer(data, requested => openGroup(id, requested)));
    if (id === 'project' && overview.example) {
      const sample = el('section', undefined, 'component-example');
      sample.append(el('h3', 'Component connection'), connectedPair(overview.example, openNode));
      map.append(sample);
    }
    if (data.symbols) {
      const section = el('section', undefined, 'symbol-section');
      const symbols = el('div');
      section.append(sectionHeading('Indexed items', data.symbols), symbols);
      map.append(section);
      loadInto(symbols, 'symbols', { id }, matchResults);
    }
    showGroupSummary(data);
    for (const result of results.querySelectorAll('.result')) result.setAttribute('aria-current', 'false');
    if (focus) focusMap();
  } catch (error) {
    if (version === navigation) map.replaceChildren(el('p', error.message, 'error'), button('Retry', () => openGroup(id, page, focus)));
  }
}

function focusMap() {
  const heading = map.querySelector('h2');
  heading?.focus({ preventScroll: true });
  if (compact.matches) heading?.scrollIntoView({ block: 'start' });
  else map.closest('.map-panel').scrollTop = 0;
}

function nodeConnections(node, direction, center, connections) {
  const data = direction === 'in' ? node.incoming : node.outgoing;
  const box = el('section', undefined, 'neighbors ' + direction);
  box.append(sectionHeading(direction === 'in' ? 'Incoming' : 'Outgoing', data.total));
  if (!data.total) {
    box.append(el('p', 'No indexed connections', 'muted'));
    return box;
  }
  for (const edge of data.items) {
    const neighbor = card(edge.node, () => openNode(edge.node.id, 0, 0, true), 'route-node');
    connections.push(direction === 'in' ? wire(edge, neighbor, center) : wire(edge, center, neighbor));
    box.append(neighbor);
  }
  if (data.total > data.size) {
    box.append(paging(data, requested => {
      const incoming = direction === 'in' ? requested : node.incoming.page;
      const outgoing = direction === 'out' ? requested : node.outgoing.page;
      openNode(node.id, incoming, outgoing);
    }, direction === 'in' ? 'incoming connections' : 'outgoing connections'));
  }
  return box;
}

async function openNode(id, incoming = 0, outgoing = 0, fromMap = false) {
  const version = ++navigation;
  const previous = fromMap && currentNode?.id !== id ? currentNode : undefined;
  try {
    const data = await request('node', { id, incoming, outgoing });
    if (version !== navigation) return;
    currentNode = data;
    selectedEdge = undefined;
    inspection++;
    breadcrumbs(data.trail, data.name);
    const header = title(data.name, data.kind);
    if (previous) header.prepend(navigationButton('← ' + previous.name, () => openNode(previous.id)));
    const diagram = el('connection-diagram', undefined, 'node-diagram');
    const center = el('div', undefined, 'card focus-node');
    center.dataset.node = data.id;
    center.append(el('span', data.kind, 'type'), el('strong', data.name));
    const connections = [];
    diagram.append(nodeConnections(data, 'in', center, connections), center, nodeConnections(data, 'out', center, connections));
    connectDiagram(diagram, connections);
    map.replaceChildren(header, diagram);
    if (data.note) map.append(el('p', data.note, 'notice'));
    showNode(data);
    for (const result of results.querySelectorAll('.result')) {
      result.setAttribute('aria-current', String(result.dataset.result === data.id));
    }
    focusMap();
  } catch (error) {
    if (version === navigation) map.replaceChildren(el('p', error.message, 'error'), button('Retry', () => openNode(id, incoming, outgoing, fromMap)));
  }
}

function showGroupSummary(group) {
  const summary = el('dl', undefined, 'facts');
  fact(summary, 'Indexed items', number.format(group.count));
  if (group.id === 'project') fact(summary, 'Source files', number.format(overview.files));
  fact(summary, 'Groups', number.format(group.children.total));
  inspector.replaceChildren(el('h3', group.name), summary);
}

function fact(list, label, value) {
  if (value === undefined || value === '' || value === null) return;
  list.append(el('dt', label), el('dd', value));
}

function source(loc) {
  const section = el('section', undefined, 'source-block');
  const editor = el('a', 'Open in VS Code');
  editor.href = 'vscode://file' + loc.file.split('/').map(encodeURIComponent).join('/') + ':' + loc.line;
  const snippet = el('pre');
  for (const [index, text] of loc.text.split('\n').entries()) {
    const line = index + loc.first;
    snippet.append(el('span', String(line).padStart(4) + '  ' + text, line === loc.line ? 'highlight' : ''));
  }
  section.append(el('p', loc.display + ':' + loc.line, 'path'), editor, snippet);
  return section;
}

function showNode(node) {
  const facts = el('dl', undefined, 'facts');
  fact(facts, 'Type', node.kind);
  fact(facts, 'Connections', number.format(node.incoming.total) + ' incoming · ' + number.format(node.outgoing.total) + ' outgoing');
  inspector.replaceChildren(el('h3', node.name), facts, source(node.loc));
}

const meanings = {
  'Sends requests': 'One part sends HTTP requests to the other.',
  'Uses data models': 'Code in this group uses the detected data models.',
  'Uses code': 'Code in one group refers to code in the other.',
  'matches HTTP method and path': 'The request and endpoint share a compatible HTTP method and path.',
  'handled by': 'The route is registered to this controller method.',
  'sends': 'The source issues an HTTP request.',
  'dispatches': 'The source dispatches a Redux action.',
  'calls': 'The source invokes this function or method.',
  'imports': 'The source imports code from this file.',
  'renders': 'The source includes this component in its JSX.',
  'uses model': 'The source uses an injected Mongoose model.',
  'contains': 'The declaration appears in this file.',
  'defines': 'The source declares this member.',
};

async function openEdge(id, context, page = 0) {
  const version = ++inspection;
  const activeNavigation = navigation;
  selectedEdge = { id: context.parent ?? id, ...context };
  refreshHighlights();
  panels.open('inspector');
  const isCurrent = () => version === inspection && activeNavigation === navigation;
  try {
    const edge = await request('edge', { id, page });
    if (!isCurrent()) return;
    const facts = el('dl', undefined, 'facts');
    fact(facts, edge.grouped ? 'From' : 'From · ' + edge.from.kind, edge.from.name);
    fact(facts, edge.grouped ? 'To' : 'To · ' + edge.to.kind, edge.to.name);
    const inferred = edge.grouped || edge.relation === 'matches HTTP method and path';
    fact(facts, inferred ? 'Purpose · inferred from source' : 'Purpose', meanings[edge.relation] ?? edge.relation);
    const details = edge.details ?? {};
    fact(facts, 'Communication', details.http ? [details.client, details.http].filter(Boolean).join(' · ') : undefined);
    fact(facts, 'Request body', details.payload);
    fact(facts, 'Handler parameters', details.parameters?.length ? details.parameters.join(', ') : undefined);
    fact(facts, 'Arguments', details.arguments ? details.arguments.join(', ') || 'No explicit arguments' : undefined);
    fact(facts, 'Declared return type', details.returns);
    fact(facts, 'Imported symbols', details.imports);
    const heading = el('h3', edge.relation);
    heading.tabIndex = -1;
    inspector.replaceChildren(el('p', 'Connection', 'type'), heading, facts);
    if (edge.grouped) {
      inspector.append(sectionHeading('Source connections', edge.count));
      for (const evidence of edge.evidence.items) {
        const control = button(undefined, () => openEdge(evidence.id, { ...context, parent: id, parentPage: page }), 'result');
        control.append(el('strong', evidence.from.name + ' → ' + evidence.to.name), el('small', evidence.relation));
        inspector.append(control);
      }
      if (edge.evidence.total > edge.evidence.size) {
        inspector.append(paging(edge.evidence, next => openEdge(id, context, next), 'source connections'));
      }
    } else {
      if (context.parent) {
        inspector.append(navigationButton('← Group connection', () => openEdge(context.parent,
          { fromId: context.fromId, toId: context.toId }, context.parentPage)));
      }
      const matched = edge.relation === 'matches HTTP method and path';
      inspector.append(sectionHeading('Source evidence', 1 + Number(Boolean(details.wrapper)) + Number(matched)), source(edge.loc));
      if (details.wrapper) inspector.append(source(details.wrapper));
      if (matched) inspector.append(source(edge.to.loc));
    }
    if (compact.matches || context.parent || page > 0) heading.focus({ preventScroll: !compact.matches });
  } catch (error) {
    if (isCurrent()) inspector.replaceChildren(el('p', error.message, 'error'), button('Retry', () => openEdge(id, context, page)));
  }
}

try {
  overview = await request('overview');
  for (const value of overview.kinds) kind.append(new Option(value, value));
  search.addEventListener('input', () => scheduleSearch());
  kind.addEventListener('change', () => scheduleSearch(true));
  get('status').textContent = number.format(overview.files) + ' files · ' + number.format(overview.edges) + ' connections';
  await openGroup('project', 0, false);
} catch (error) {
  get('status').textContent = error.message;
} finally {
  map.setAttribute('aria-busy', 'false');
}
