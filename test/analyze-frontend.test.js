import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { analyze } from '../src/analyze.js';
import { createProjectIndex } from '../src/project-index.js';

test('keeps Axios helper requests distinct at frontend call sites', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-flow-frontend-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'client.js'), `
    import axios from 'axios';
    export const post = (url, body) => axios.post(url, body);
  `);
  fs.writeFileSync(path.join(root, 'screens.jsx'), `
    import { post as send } from './client.js';
    export function Courses({ payload }) {
      send('course/list', payload);
      send('/course/outline?expand=true', { expanded: true });
      return <section />;
    }
  `);
  const { nodes, edges } = analyze([root]);
  const screen = nodes.find(node => node.kind === 'Component' && node.name === 'Courses');
  assert.ok(screen);
  const requests = edges.filter(edge => edge.from === screen.id && edge.relation === 'sends');
  assert.deepEqual(requests.map(edge => nodes.find(node => node.id === edge.to).name), [
    'POST /course/list', 'POST /course/outline',
  ]);
  assert.deepEqual(requests.map(edge => edge.details.payload), ['payload', '{ expanded: true }']);
  assert.ok(requests.every(edge => edge.loc.file.endsWith('screens.jsx') && edge.details.wrapper.file.endsWith('client.js')));
  assert.equal(edges.filter(edge => edge.relation === 'matches HTTP method and path').length, 0);
});

test('finds component text and placeholders without indexing runtime values or unrelated props', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-flow-labels-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'Account.jsx'), `
    const prompt = 'Work email address';
    export function Account({ name }) {
      return <>
        <Text>Manage your account</Text>
        <Text>{\`Hello, \${name}\`}</Text>
        <Input placeholder={prompt} testID="account-test-id" />
        <Button title="Save changes" />
      </>;
    }
  `);
  const index = createProjectIndex(analyze([root]));
  for (const label of ['Manage your account', 'Work email address', 'Save changes']) {
    const { items } = index.search(label.toUpperCase(), 'Component', 0);
    assert.equal(items.length, 1);
    assert.equal(items[0].name, 'Account');
    assert.equal(items[0].matchedText, label);
  }
  assert.equal(index.search('hello', 'Component', 0).total, 0);
  assert.equal(index.search('account-test-id', 'Component', 0).total, 0);
});
