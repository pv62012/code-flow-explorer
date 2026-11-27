import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProjectIndex } from '../src/project-index.js';

function node(id, name, kind, root, relative, packageRoot = root) {
  return { id, name, kind, loc: { root, packageRoot, file: root + '/' + relative, display: relative, text: 'source' } };
}

test('serves a bounded overview while preserving drill-down and route evidence', () => {
  const nodes = [
    node('form', 'NewEvent', 'Component', '/web', 'src/pages/Events.jsx'),
    node('http', 'POST /event', 'Request', '/web', 'src/state/events.js'),
    node('route', 'POST /event', 'Endpoint', '/api', 'src/events/events.controller.ts'),
    node('handler', 'EventsController.create', 'Method', '/api', 'src/events/events.controller.ts'),
    node('model', 'Event', 'Model', '/api', 'src/events/events.service.ts'),
  ];
  const edges = [
    { id: 'match', from: 'http', to: 'route', relation: 'matches HTTP method and path', details: { payload: 'payload' } },
    { id: 'handler', from: 'route', to: 'handler', relation: 'handled by' },
    { id: 'db', from: 'handler', to: 'model', relation: 'uses model' },
  ];
  const index = createProjectIndex({ nodes, edges, files: 4 });
  assert.deepEqual(index.overview.children.items.map(item => item.name), ['Web app', 'Backend API', 'Database']);
  assert.equal(index.overview.links.length, 2);
  assert.ok(!JSON.stringify(index.overview).includes('"text"'));
  const route = index.search('post /event', 'Endpoint', 0).items[0];
  const detail = index.node(route.id, 0, 0);
  assert.deepEqual(detail.trail.map(group => group.name), ['Backend API', 'Events']);
  assert.equal(index.symbols(detail.trail.at(-1).id, 0).total, 2);
  assert.equal(detail.incoming.items[0].node.id, 'http');
  assert.equal(index.edge(detail.incoming.items[0].id, 0).details.payload, 'payload');
  const groupEdge = index.overview.links.find(link => link.relation === 'Sends requests');
  assert.equal(index.edge(groupEdge.id, 0).evidence.items[0].id, 'match');
});

test('paginates large scopes, high-degree connections, and search for isolated symbols', () => {
  const nodes = [
    node('shared', 'Shared', 'Function', '/repo', 'packages/core/src/index.ts', '/repo/packages/core'),
    ...Array.from({ length: 15 }, (_, i) => node(
      'caller-' + i, 'Caller ' + i, 'Function', '/repo', 'packages/pkg-' + i + '/src/index.ts', '/repo/packages/pkg-' + i,
    )),
    ...Array.from({ length: 50 }, (_, i) => node('view-' + i, 'View ' + i, 'Component', '/repo', 'packages/web/src/view.ts', '/repo/packages/web')),
  ];
  const edges = nodes.filter(item => item.id.startsWith('caller-')).map(item => ({
    id: item.id, from: item.id, to: 'shared', relation: 'calls',
  }));
  const index = createProjectIndex({ nodes, edges, files: 17 });
  const root = index.overview.children.items[0].id;
  const first = index.group(root, 0);
  assert.equal(first.children.total, 17);
  assert.equal(first.children.items.length, 6);
  assert.equal(index.groupLinks(root, 1).items.length, 3);
  assert.equal(index.node('shared', 2, 0).incoming.items.length, 5);
  assert.equal(index.node('shared', 2, 0).incoming.total, 15);
  const results = index.search('view', 'Component', 2);
  assert.equal(results.total, 50);
  assert.equal(results.items.length, 2);
  assert.equal(index.node(results.items[0].id, 0, 0).incoming.total, 0);
  const custom = createProjectIndex({ nodes, edges, files: 17 }, [
    { name: 'User interface', directory: '/repo/packages/web' },
  ]);
  assert.deepEqual(custom.node('view-1', 0, 0).trail.map(group => group.name), ['User interface']);
});
