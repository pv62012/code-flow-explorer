#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { analyze } from './analyze.js';
import { createProjectIndex } from './project-index.js';

function readGrouping(file) {
  if (!file) return [];
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(config) || config.some(rule => typeof rule?.name !== 'string' || !rule.name.trim() ||
    typeof rule.directory !== 'string' || !rule.directory.trim())) {
    throw new Error('The groups file must contain an array of { "name": "…", "directory": "…" } rules.');
  }
  return config.map(rule => ({ name: rule.name.trim(),
    directory: fs.realpathSync(path.resolve(path.dirname(file), rule.directory)),
  }));
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string', default: '4173' },
      'no-open': { type: 'boolean' },
      groups: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log('Usage: code-flow [--port 4173] [--no-open] [--groups file.json] [source-directory ...]');
  } else {
    const port = Number(values.port);
    if (!/^\d+$/.test(values.port) || port < 0 || port > 65535) throw new Error('Choose a port between 0 and 65535.');
    const roots = [...new Set((positionals.length ? positionals : ['.']).map(root => fs.realpathSync(root)))];
    for (const root of roots) {
      if (!fs.statSync(root).isDirectory()) throw new Error(`Expected a directory: ${root}`);
    }
    const grouping = readGrouping(values.groups);
    const graph = analyze(roots);
    if (!graph.files) throw new Error('No supported source files found. Pass a JavaScript or TypeScript project directory.');
    const index = createProjectIndex(graph, grouping);
    const resources = new Map([
      ['/', ['text/html; charset=utf-8', 'index.html']],
      ['/style.css', ['text/css; charset=utf-8', 'style.css']],
      ['/app.js', ['text/javascript; charset=utf-8', 'app.js']],
      ['/diagram.js', ['text/javascript; charset=utf-8', 'diagram.js']],
      ['/panels.js', ['text/javascript; charset=utf-8', 'panels.js']],
    ].map(([url, [type, file]]) => [url, [type, fs.readFileSync(new URL(`./web/${file}`, import.meta.url))]]));
    resources.set('/api/overview', ['application/json; charset=utf-8', JSON.stringify(index.overview)]);

    function dataResource(url) {
      const id = url.searchParams.get('id');
      const number = key => {
        const value = Number(url.searchParams.get(key));
        return Number.isSafeInteger(value) && value >= 0 ? value : 0;
      };
      const page = number('page');
      let data;
      switch (url.pathname) {
        case '/api/group': data = index.group(id, page); break;
        case '/api/group-links': data = index.groupLinks(id, page); break;
        case '/api/symbols': data = index.symbols(id, page); break;
        case '/api/search': data = index.search(url.searchParams.get('q') ?? '', url.searchParams.get('kind'), page); break;
        case '/api/node': data = index.node(id, number('incoming'), number('outgoing')); break;
        case '/api/edge': data = index.edge(id, page); break;
      }
      return data === undefined ? undefined : ['application/json; charset=utf-8', JSON.stringify(data)];
    }
    const server = http.createServer((req, res) => {
      const address = server.address();
      if (req.headers.host !== `127.0.0.1:${address.port}` && req.headers.host !== `localhost:${address.port}`) {
        res.writeHead(403).end();
        return;
      }
      if (!req.url.startsWith('/')) {
        res.writeHead(400).end();
        return;
      }
      const url = new URL('http://127.0.0.1' + req.url);
      const resource = req.method === 'GET' && (resources.get(url.pathname) ?? dataResource(url));
      if (!resource) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': resource[0], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      }).end(resource[1]);
    });
    server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Choose another with --port.` : error.message);
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      console.log(`Indexed ${graph.files} files. Open ${url}`);
      if (!values['no-open']) {
        const [command, ...args] = process.platform === 'darwin' ? ['open'] :
          process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler'] : ['xdg-open'];
        const browser = spawn(command, [...args, url], { stdio: 'ignore' });
        browser.on('error', () => {});
        browser.unref();
      }
    });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
