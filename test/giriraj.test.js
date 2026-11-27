import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { test } from 'node:test';
import { analyze } from '../src/analyze.js';

const roots = [process.env.GIRIRAJ_FRONTEND, process.env.GIRIRAJ_BACKEND];

test('discovers Create Event and Event Details from Giriraj source', {
  skip: roots.every(root => !root) && 'Set GIRIRAJ_FRONTEND and GIRIRAJ_BACKEND to run the integration test',
}, () => {
  assert.ok(roots.every(Boolean), 'Set both Giriraj project directories');
  const { nodes, edges } = analyze(roots.map(root => fs.realpathSync(path.resolve(root))));
  const cases = [
    [
      ['Component', 'NewEvent'], ['Function', 'submit'], ['Action', 'addEvent'],
      ['Request', 'POST /event'], ['Endpoint', 'POST /event'],
      ['Method', 'EventController.create'], ['Method', 'EventService.create'], ['Model', 'Event'],
    ],
    [
      ['Component', 'EventDetails'], ['Function', 'getDetails'], ['Action', 'getEventDetails'],
      ['Request', 'GET /event/*'], ['Endpoint', 'GET /event/:id'],
      ['Method', 'EventController.findOne'], ['Method', 'EventService.findOne'], ['Model', 'Event'],
    ],
  ];
  const relationships = ['defines', 'dispatches', 'sends', 'matches HTTP method and path', 'handled by', 'calls', 'uses model'];
  for (const chain of cases) {
    let candidates = nodes.filter(node => node.kind === chain[0][0] && node.name === chain[0][1]);
    for (const [index, [kind, name]] of chain.slice(1).entries()) {
      const ids = new Set(candidates.map(node => node.id));
      const connected = edges.filter(edge => ids.has(edge.from) && edge.relation === relationships[index]);
      candidates = nodes.filter(node => node.kind === kind && node.name === name &&
        connected.some(edge => edge.to === node.id));
      assert.ok(candidates.length, `Missing ${relationships[index]} → ${name}`);
      for (const node of candidates) {
        assert.ok(node.loc.line > 0 && node.loc.text.trim().length > 0);
        assert.ok(connected.some(edge => edge.to === node.id && edge.loc.line > 0 && edge.loc.text.trim().length > 0));
      }
    }
  }
});
