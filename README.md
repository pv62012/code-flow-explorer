# Code Flow Explorer

A local browser UI for following relationships across JavaScript and TypeScript source. Browse files, components, functions, Redux actions, Axios requests, NestJS endpoints, services, and injected Mongoose models.

## Run locally

Use Node.js 20 or later. From the project you want to explore:

```sh
npx --package=code-flow-explorer code-flow .
```

To run from a checkout of Code Flow Explorer:

```sh
npm install
npm start -- --port 4173 /path/to/project
```

Pass one or more project directories, such as separate frontend and backend folders. With no directories, the CLI scans the current directory. It scans supported source files across each root and skips common dependency, build, coverage, and test files. Use `--port 0` to let the OS choose a port and `--no-open` to print the URL without opening a browser. Restart the CLI to reindex after changes.

The initial map shows the project groups and their connections. Select a group to explore the next level, or search for `POST /event` and choose the endpoint to jump directly to its location. Follow incoming and outgoing connections by selecting a neighboring node. Select an arrow to highlight its endpoints and open the connection inspector. The inspector shows communication details available in the index, source snippets, and VS Code links.

For a frontend-only scan, pass the frontend directory by itself. Search for a component, action, or request. The explorer can trace a request through a shared Axios helper when the helper directly forwards the URL and the caller supplies a path that can be resolved from source. The connection inspector links to both the call site and the helper.

Use the panel buttons to collapse either side and drag the separators on desktop to resize them. The focused separator also supports arrow keys and Home or End. Widths and collapsed states are saved in the current browser. Selecting an arrow reopens the inspector.

### Customize the map groups

By default, the map groups items by scanned root, then by package and folder. Use `--groups groups.json` to assign particular directories to named top-level groups:

```json
[
  { "name": "Customer portal", "directory": "./apps/portal" },
  { "name": "Orders", "directory": "./services/orders" }
]
```

Directories are resolved relative to the groups file and must be within a scanned project to affect the map. The most specific matching rule wins. Rules with the same name combine their directories into one group.

The explorer reads source from disk and binds to `127.0.0.1`. Its full index stays in local server memory. The browser loads the overview, groups, search results, and evidence in bounded pages. HTTP links use a unique method and path match within the scanned roots. Treat them as source-based inferences, since runtime host selection, global route prefixes, dynamic routing, and arbitrary wrappers can change what actually happens. Live request tracing is outside this version.

## Run the tests

```sh
npm test
```

The optional Giriraj integration test runs when `GIRIRAJ_FRONTEND` and `GIRIRAJ_BACKEND` point to the corresponding local fixtures. Those applications are separate from this repository.
