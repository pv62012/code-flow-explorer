import path from 'node:path';

const groupOrder = ['Web app', 'Mobile app', 'Backend API', 'Source', 'Database'];
const nodeOrder = ['Endpoint', 'Component', 'Service', 'Controller', 'Action', 'Method', 'Request', 'Model', 'Module'];
const formatName = value => value.replace(/[-_]+/g, ' ').replace(/^./, letter => letter.toUpperCase());
const rank = (order, value) => order.includes(value) ? order.indexOf(value) : order.length;
const pageOf = (items, page, size, project = value => value) => ({
  total: items.length, page, size, items: items.slice(page * size, (page + 1) * size).map(project),
});

function summarize(node) {
  return { id: node.id, name: node.name, kind: node.kind, path: node.loc.display };
}

export function createProjectIndex(graph, grouping = []) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const edges = new Map(graph.edges.map(edge => [edge.id, edge]));
  const groups = new Map();
  const byNode = new Map();
  const byRoot = new Map();
  const incoming = new Map();
  const outgoing = new Map();
  const groupLinks = new Map();

  function makeGroup(id, name, parent, kind) {
    if (!groups.has(id)) {
      const group = { id, name, parent, kind, groups: [], nodes: [], links: new Map(), count: 0 };
      groups.set(id, group);
      if (parent) parent.groups.push(group);
    }
    return groups.get(id);
  }

  const project = makeGroup('project', 'Project overview', null, 'Project');
  for (const node of nodes.values()) {
    const root = node.loc.root;
    if (!byRoot.has(root)) byRoot.set(root, { components: false, endpoints: false });
    const info = byRoot.get(root);
    info.components ||= node.kind === 'Component';
    info.endpoints ||= node.kind === 'Endpoint';
  }

  const kinds = new Map();
  const mobileRoots = new Set(graph.mobileRoots);
  for (const [root, info] of byRoot) {
    let kind = 'Source';
    if (!info.endpoints && mobileRoots.has(root)) kind = 'Mobile app';
    else if (info.components && !info.endpoints) kind = 'Web app';
    else if (info.endpoints && !info.components) kind = 'Backend API';
    kinds.set(root, kind);
  }
  const counts = new Map();
  for (const kind of kinds.values()) counts.set(kind, (counts.get(kind) ?? 0) + 1);

  const rules = [...grouping].sort((a, b) => b.directory.length - a.directory.length);
  const assigned = new Map();
  for (const node of nodes.values()) {
    const { file, root, packageRoot } = node.loc;
    const name = formatName(path.basename(root) || root);
    const kind = kinds.get(root);
    let group;
    if (node.kind === 'Model') {
      group = makeGroup('database', 'Database', project, 'Database');
    } else {
      if (!assigned.has(file)) assigned.set(file, rules.find(rule =>
        file === rule.directory || file.startsWith(rule.directory.endsWith(path.sep) ? rule.directory : rule.directory + path.sep)));
      const rule = assigned.get(file);
      group = rule ? makeGroup('configured:' + rule.name, rule.name, project, 'Group') :
        makeGroup('root:' + root, kind !== 'Source' && counts.get(kind) === 1 ? kind : name, project, kind);
      let base = rule?.directory ?? root;
      if (!rule && packageRoot && packageRoot !== root) {
        group = makeGroup('package:' + packageRoot, formatName(path.basename(packageRoot)), group, 'Package');
        base = packageRoot;
      }
      const folders = path.dirname(path.relative(base, file)).split(path.sep);
      if (folders[0] === 'src') folders.shift();
      for (const folder of folders.filter(part => part !== '.')) {
        group = makeGroup(group.id + '/' + folder, formatName(folder), group, 'Folder');
      }
    }
    group.nodes.push(node);
    byNode.set(node.id, group);
    for (let ancestor = group; ancestor; ancestor = ancestor.parent) ancestor.count += 1;
  }

  function recordConnection(index, origin, target, edge) {
    if (!index.has(origin)) index.set(origin, new Map());
    const links = index.get(origin);
    const key = JSON.stringify([target, edge.relation]);
    if (!links.has(key)) links.set(key, []);
    links.get(key).push(edge);
  }

  function recordCrossing(parent, from, to, edge) {
    const relation = edge.relation === 'matches HTTP method and path' ? 'Sends requests' :
      to.kind === 'Database' ? 'Uses data models' : 'Uses code';
    const id = JSON.stringify([parent.id, from.id, to.id, relation]);
    if (!parent.links.has(id)) {
      const link = { id, from, to, relation, evidence: [] };
      parent.links.set(id, link);
      groupLinks.set(id, link);
    }
    parent.links.get(id).evidence.push(edge);
  }

  for (const edge of edges.values()) {
    recordConnection(outgoing, edge.from, edge.to, edge);
    recordConnection(incoming, edge.to, edge.from, edge);
    let from = byNode.get(edge.from);
    let to = byNode.get(edge.to);
    if (from === to) continue;
    const ancestors = new Map();
    for (let group = from; group.parent; group = group.parent) ancestors.set(group.parent, group);
    while (to.parent && !ancestors.has(to.parent)) to = to.parent;
    if (to.parent) {
      from = ancestors.get(to.parent);
      if (from !== to) recordCrossing(to.parent, from, to, edge);
    }
  }

  const groupSummary = group => ({ id: group.id, name: group.name, kind: group.kind, count: group.count });
  const breadcrumb = group => {
    const trail = [];
    for (let current = group; current?.parent; current = current.parent) trail.unshift(groupSummary(current));
    return trail;
  };
  const nodeSort = (a, b) => rank(nodeOrder, a.kind) - rank(nodeOrder, b.kind) || a.name.localeCompare(b.name);
  const searchItems = [...nodes.values()].sort(nodeSort).map(node => ({
    node, text: `${node.name} ${node.kind} ${node.loc.display}`.toLowerCase(),
    labels: (node.uiText ?? []).map(value => ({ value, text: value.toLowerCase() })),
  }));

  for (const group of groups.values()) {
    group.groups.sort((a, b) => rank(groupOrder, a.kind) - rank(groupOrder, b.kind) || a.name.localeCompare(b.name));
    group.nodes.sort(nodeSort);
    group.links = [...group.links.values()];
  }
  for (const index of [incoming, outgoing]) {
    for (const [id, links] of index) index.set(id, [...links.values()]);
  }

  function groupConnection(link) {
    return { id: link.id, from: groupSummary(link.from), to: groupSummary(link.to),
      relation: link.relation, count: link.evidence.length };
  }

  function groupPage(group, page) {
    const children = pageOf(group.groups, page, 6, groupSummary);
    const visible = new Set(children.items.map(item => item.id));
    const links = [];
    for (const link of group.links) {
      if (visible.has(link.from.id) && visible.has(link.to.id)) links.push(groupConnection(link));
    }
    return { ...groupSummary(group), trail: breadcrumb(group), children, links,
      connectionCount: group.links.length, symbols: group.nodes.length };
  }

  function connections(id, index, direction, page) {
    const items = index.get(id) ?? [];
    return pageOf(items, page, 5, evidence => {
      const edge = evidence[0];
      return { id: edge.id, relation: edge.relation, count: evidence.length,
        node: summarize(nodes.get(direction === 'in' ? edge.from : edge.to)) };
    });
  }

  // Cache the bounded first view once for the lifetime of the snapshot.
  const componentExample = project.groups.length === 1 ? graph.edges.find(edge => edge.relation === 'renders' &&
    nodes.get(edge.from)?.kind === 'Component' && nodes.get(edge.to)?.kind === 'Component') : undefined;
  const overview = { ...groupPage(project, 0), files: graph.files, nodes: graph.nodes.length,
    example: componentExample && { id: componentExample.id, relation: componentExample.relation,
      from: summarize(nodes.get(componentExample.from)), to: summarize(nodes.get(componentExample.to)) },
    edges: graph.edges.length, kinds: [...new Set(graph.nodes.map(node => node.kind))].sort() };

  return {
    overview,
    group(id, page) {
      const group = groups.get(id);
      return group ? groupPage(group, page) : undefined;
    },
    groupLinks(id, page) {
      const group = groups.get(id);
      return group ? pageOf(group.links, page, 12, groupConnection) : undefined;
    },
    symbols(id, page) {
      const group = groups.get(id);
      return group ? pageOf(group.nodes, page, 15, summarize) : undefined;
    },
    search(query, kind, page) {
      const terms = query.toLowerCase().trim().split(/\s+/);
      const size = 24;
      const items = [];
      let total = 0;
      for (const entry of searchItems) {
        if (kind && entry.node.kind !== kind) continue;
        const remaining = terms.filter(term => !entry.text.includes(term));
        const match = remaining.length ? entry.labels.find(label => remaining.every(term => label.text.includes(term))) : undefined;
        if (remaining.length && !match) continue;
        if (total >= page * size && items.length < size) items.push({ ...summarize(entry.node), matchedText: match?.value });
        total++;
      }
      return { total, page, size, items };
    },
    node(id, inPage, outPage) {
      const node = nodes.get(id);
      if (!node) return undefined;
      return { ...node, trail: breadcrumb(byNode.get(id)),
        incoming: connections(id, incoming, 'in', inPage), outgoing: connections(id, outgoing, 'out', outPage) };
    },
    edge(id, page) {
      const group = groupLinks.get(id);
      if (group) return {
        ...groupConnection(group), grouped: true,
        evidence: pageOf(group.evidence, page, 12, edge => ({
          id: edge.id, from: summarize(nodes.get(edge.from)), to: summarize(nodes.get(edge.to)), relation: edge.relation,
        })),
      };
      const edge = edges.get(id);
      return edge ? { ...edge, from: nodes.get(edge.from), to: nodes.get(edge.to) } : undefined;
    },
  };
}
