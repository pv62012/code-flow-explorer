import ts from 'typescript';
import path from 'node:path';
import fs from 'node:fs';

const verbs = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);
const extensions = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'];
const normalize = (...parts) => '/' + parts.join('/').split('/').filter(Boolean).join('/');
const uiTextProps = new Set(['title', 'label', 'text', 'placeholder', 'accessibilityLabel', 'aria-label', 'buttonTitle', 'screenTitle']);

function isMobileRoot(root) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    return ['dependencies', 'devDependencies', 'peerDependencies'].some(field =>
      Boolean(manifest?.[field]?.['react-native']));
  } catch {
    return false;
  }
}

export function analyze(roots) {
  const files = new Map();
  const packageRoots = new Map();
  function nearestPackage(folder, root) {
    if (folder === root) return root;
    if (!packageRoots.has(folder)) {
      packageRoots.set(folder, fs.existsSync(path.join(folder, 'package.json')) ? folder :
        nearestPackage(path.dirname(folder), root));
    }
    return packageRoots.get(folder);
  }

  for (const root of roots) {
    packageRoots.clear();
    for (const file of ts.sys.readDirectory(root, extensions, [
      '**/node_modules/**', '**/dist/**', '**/build/**', '**/.*/**', '**/coverage/**',
    ])) {
      if (!/\.(spec|test|d)\.[jt]sx?$/.test(file) && !files.has(file)) {
        files.set(file, { root, label: path.basename(root), packageRoot: nearestPackage(path.dirname(file), root) });
      }
    }
  }
  const program = ts.createProgram([...files.keys()], {
    allowJs: true, jsx: ts.JsxEmit.Preserve, experimentalDecorators: true,
    module: ts.ModuleKind.NodeNext, maxNodeModuleJsDepth: 0, skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  const sources = program.getSourceFiles().filter(source => files.has(source.fileName));
  const nodes = new Map();
  const edges = new Map();
  const declarations = new Map();
  const modules = new Map();
  const endpoints = [];
  const requests = [];
  const owners = new Map();
  const sourceLines = new Map();

  function location(ast) {
    const source = ast.getSourceFile();
    const file = source.fileName;
    const { label, root, packageRoot } = files.get(file);
    if (!sourceLines.has(source)) sourceLines.set(source, source.text.split(/\r?\n/));
    const lines = sourceLines.get(source);
    const line = source.getLineAndCharacterOfPosition(ast.getStart()).line + 1;
    const first = Math.max(1, line - 5);
    return { file, root, packageRoot, display: path.join(label, path.relative(root, file)), line, first,
      text: lines.slice(first - 1, line + 7).join('\n') };
  }

  function add(kind, name, ast, declaration = ast) {
    const loc = location(ast);
    const id = `${kind}:${loc.file}:${ast.getStart()}`;
    const node = { id, kind, name, loc };
    nodes.set(id, node);
    declarations.set(declaration, node);
    return node;
  }

  function link(from, to, relation, ast, details) {
    if (!from || !to || from === to) return;
    const loc = location(ast);
    const id = JSON.stringify([from.id, to.id, relation, loc.line, ast.getStart()]);
    edges.set(id, { id, from: from.id, to: to.id, relation, loc, details });
  }

  function symbolAt(ast) {
    const symbol = checker.getSymbolAtLocation(ast);
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  }

  function target(ast) {
    const symbol = symbolAt(ast);
    return symbol?.declarations?.map(decl => declarations.get(decl)).find(Boolean);
  }

  function string(ast, visited = new Set(), allowUnknown = true) {
    if (!ast || visited.has(ast)) return undefined;
    visited.add(ast);
    if (ts.isStringLiteralLike(ast)) return ast.text;
    if (ts.isTemplateExpression(ast)) {
      let text = ast.head.text;
      for (const span of ast.templateSpans) {
        const value = string(span.expression, new Set(visited), allowUnknown);
        if (value === undefined && !allowUnknown) return undefined;
        text += (value ?? '*') + span.literal.text;
      }
      return text;
    }
    if (ts.isIdentifier(ast)) {
      const decl = symbolAt(ast)?.valueDeclaration;
      if (decl && ts.isVariableDeclaration(decl) && (decl.parent.flags & ts.NodeFlags.Const)) {
        return string(decl.initializer, visited, allowUnknown);
      }
    }
    return undefined;
  }

  function visibleText(ast) {
    if (ts.isJsxText(ast)) return ast.text;
    if (ts.isJsxExpression(ast) && (ts.isJsxElement(ast.parent) || ts.isJsxFragment(ast.parent))) {
      return string(ast.expression, new Set(), false);
    }
    if (ts.isJsxAttribute(ast) && uiTextProps.has(ast.name.getText()) && ast.initializer) {
      const value = ts.isJsxExpression(ast.initializer) ? ast.initializer.expression : ast.initializer;
      return string(value, new Set(), false);
    }
    return undefined;
  }

  function decorators(ast) {
    return ts.canHaveDecorators(ast) ? ts.getDecorators(ast) ?? [] : [];
  }

  function decoratorName(decorator) {
    const expr = decorator.expression;
    return ts.isCallExpression(expr) && ts.isIdentifier(expr.expression) ? expr.expression.text : '';
  }

  function parameters(ast) {
    return ast.parameters.map(parameter => {
      const binding = decorators(parameter).map(decoratorName).find(name => ['Body', 'Param', 'Query', 'Req', 'Headers'].includes(name));
      const type = parameter.type?.getText();
      return [binding && '@' + binding, parameter.name.getText() + (type ? ': ' + type : '')].filter(Boolean).join(' ');
    });
  }

  function argumentList(args) {
    return args.map(arg => arg.getText().replace(/\s+/g, ' ').slice(0, 180));
  }

  function walk(ast, visit) {
    visit(ast);
    ts.forEachChild(ast, child => walk(child, visit));
  }

  function includesJsx(ast) {
    let found = false;
    walk(ast, child => { if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) found = true; });
    return found;
  }

  for (const source of sources) {
    const module = add('Module', path.basename(source.fileName), source);
    modules.set(source, module);
    walk(source, ast => {
      let node;
      if (ts.isClassDeclaration(ast) && ast.name) {
        const names = decorators(ast).map(decoratorName);
        const kind = names.includes('Controller') ? 'Controller' : names.includes('Injectable') ? 'Service' : 'Class';
        node = add(kind, ast.name.text, ast.name, ast);
      } else if (ts.isFunctionDeclaration(ast) && ast.name) {
        const kind = /^[A-Z]/.test(ast.name.text) && includesJsx(ast) ? 'Component' : 'Function';
        node = add(kind, ast.name.text, ast.name, ast);
        owners.set(ast, node);
      } else if (ts.isVariableDeclaration(ast) && ts.isIdentifier(ast.name) && ast.initializer) {
        const init = ast.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          const kind = /^[A-Z]/.test(ast.name.text) && includesJsx(init) ? 'Component' : 'Function';
          node = add(kind, ast.name.text, ast.name, ast);
          owners.set(init, node);
        } else if (ts.isCallExpression(init) && init.expression.getText() === 'createAsyncThunk') {
          node = add('Action', ast.name.text, ast.name, ast);
          owners.set(init, node);
        }
      } else if (ts.isMethodDeclaration(ast) && ts.isClassDeclaration(ast.parent) && ast.parent.name) {
        node = add('Method', `${ast.parent.name.text}.${ast.name.getText()}`, ast.name, ast);
        owners.set(ast, node);
        link(declarations.get(ast.parent), node, 'defines', ast.name);
        const controller = decorators(ast.parent).find(item => decoratorName(item) === 'Controller');
        if (controller) {
          for (const route of decorators(ast)) {
            const verb = decoratorName(route).toLowerCase();
            if (!verbs.has(verb)) continue;
            const prefixArg = controller.expression.arguments[0];
            const routeArg = route.expression.arguments[0];
            const prefix = prefixArg ? string(prefixArg) : '';
            const suffix = routeArg ? string(routeArg) : '';
            if (prefix === undefined || suffix === undefined) continue;
            const pathname = normalize(prefix, suffix);
            const endpoint = add('Endpoint', `${verb.toUpperCase()} ${pathname}`, route);
            const details = { parameters: parameters(ast), returns: ast.type?.getText() };
            endpoints.push({ verb, pathname, node: endpoint, details });
            link(endpoint, node, 'handled by', route, details);
          }
        }
      } else if (ts.isParameter(ast) && ts.isConstructorDeclaration(ast.parent)) {
        const injection = decorators(ast).find(item => decoratorName(item) === 'InjectModel');
        if (injection) {
          const arg = injection.expression.arguments[0];
          const model = arg && ts.isPropertyAccessExpression(arg) && arg.name.text === 'name' ? arg.expression.getText() : string(arg);
          node = add('Model', model ?? ast.name.getText(), ast.name, ast);
        }
      }
      if (node) link(module, node, 'contains', ast.name);
    });
  }

  function axiosClient(ast) {
    const symbol = symbolAt(ast);
    const declaration = symbol?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const init = declaration.initializer;
      return ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) &&
        init.expression.name.text === 'create' && axiosClient(init.expression.expression);
    }
    return checker.getSymbolAtLocation(ast)?.declarations?.some(decl => {
      let current = decl;
      while (current && !ts.isImportDeclaration(current)) current = current.parent;
      return current?.moduleSpecifier.text === 'axios';
    }) ?? false;
  }

  function reduxDispatch(ast) {
    if (!ts.isIdentifier(ast)) return false;
    const declaration = symbolAt(ast)?.valueDeclaration;
    const init = declaration && ts.isVariableDeclaration(declaration) && declaration.initializer;
    return init && ts.isCallExpression(init) && init.expression.getText() === 'useDispatch';
  }

  function axiosMethod(expression) {
    if (!ts.isPropertyAccessExpression(expression)) return undefined;
    const verb = expression.name.text;
    return verbs.has(verb) && axiosClient(expression.expression) ? verb : undefined;
  }

  const wrappers = new Map();
  function axiosWrapper(declaration) {
    if (!declaration) return undefined;
    if (wrappers.has(declaration)) return wrappers.get(declaration);
    wrappers.set(declaration, undefined);
    const fn = ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
    if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) || !fn.body) return undefined;
    let expression = fn.body;
    if (ts.isBlock(expression)) {
      if (expression.statements.length !== 1 || !ts.isReturnStatement(expression.statements[0])) return undefined;
      expression = expression.statements[0].expression;
    }
    if (!expression || !ts.isCallExpression(expression)) return undefined;
    const verb = axiosMethod(expression.expression);
    if (!verb) return undefined;

    const parameterIndex = argument => {
      if (!argument || !ts.isIdentifier(argument)) return -1;
      const parameter = symbolAt(argument)?.valueDeclaration;
      return fn.parameters.indexOf(parameter);
    };
    const urlIndex = parameterIndex(expression.arguments[0]);
    if (urlIndex < 0) return undefined;
    const wrapper = { verb, urlIndex, payloadIndex: parameterIndex(expression.arguments[1]), call: expression };
    wrappers.set(declaration, wrapper);
    return wrapper;
  }

  function addRequest(owner, ast, verb, url, body, helper) {
    const raw = string(url);
    const pathname = raw?.replace(/^https?:\/\/[^/?#]+\/?/i, '/').split(/[?#]/)[0];
    const route = pathname && !/^(?:\*|\/\/|[\w+.-]+:)/.test(pathname) ? normalize(pathname) : undefined;
    // A dynamic wrapper call is already represented by its generic request.
    if (helper && !route) return;
    const node = add('Request', `${verb.toUpperCase()} ${route ?? '(dynamic URL)'}`, ast);
    const payload = ['post', 'patch', 'put'].includes(verb) ? body?.getText().slice(0, 180) : undefined;
    const details = {
      http: node.name,
      client: helper ? 'Axios via ' + helper.name : 'Axios',
      payload,
      wrapper: helper ? location(helper.call) : undefined,
    };
    requests.push({ verb, route, node, ast, details });
    link(owner, node, 'sends', ast, details);
  }

  for (const source of sources) {
    const module = modules.get(source);
    walk(source, ast => {
      if (ts.isImportDeclaration(ast)) {
        const imported = checker.getSymbolAtLocation(ast.moduleSpecifier)?.valueDeclaration;
        link(module, modules.get(imported), 'imports', ast, { imports: ast.importClause?.getText() });
      }
      let owner;
      const text = visibleText(ast)?.replace(/\s+/g, ' ').trim();
      let textOwner;
      for (let ancestor = ast.parent; ancestor && (!owner || (text && !textOwner)); ancestor = ancestor.parent) {
        const candidate = owners.get(ancestor);
        owner ??= candidate;
        if (candidate?.kind === 'Component') textOwner = candidate;
      }
      owner ??= module;
      if (text && textOwner) (textOwner.uiText ??= new Set()).add(text);
      const nested = owners.get(ast);
      if (nested && owner.kind !== 'Module' && nested.kind === 'Function') {
        link(owner, nested, 'defines', ast.parent && ts.isVariableDeclaration(ast.parent) ? ast.parent.name : ast);
      }
      if (ts.isJsxOpeningElement(ast) || ts.isJsxSelfClosingElement(ast)) {
        link(owner, target(ast.tagName), 'renders', ast.tagName);
      }
      if (ts.isNewExpression(ast)) {
        const model = target(ast.expression);
        if (model?.kind === 'Model') link(owner, model, 'uses model', ast.expression);
      }
      if (!ts.isCallExpression(ast)) return;
      const expr = ast.expression;
      const callee = target(expr);
      const dispatched = callee?.kind === 'Action' && ts.isCallExpression(ast.parent) && reduxDispatch(ast.parent.expression);
      if (callee) {
        const declaration = symbolAt(expr)?.valueDeclaration;
        link(owner, callee, dispatched ? 'dispatches' : 'calls', expr, {
          arguments: argumentList(ast.arguments), returns: declaration?.type?.getText(),
        });
        const wrapper = axiosWrapper(declaration);
        if (wrapper) {
          addRequest(owner, ast, wrapper.verb, ast.arguments[wrapper.urlIndex],
            ast.arguments[wrapper.payloadIndex], { name: callee.name, call: wrapper.call });
        }
      }
      if (!ts.isPropertyAccessExpression(expr)) return;
      const receiver = target(expr.expression);
      if (receiver?.kind === 'Model') link(owner, receiver, 'uses model', expr);
      const verb = axiosMethod(expr);
      if (verb) addRequest(owner, ast, verb, ast.arguments[0], ast.arguments[1]);
    });
  }

  const exactRoutes = new Map();
  const parameterizedRoutes = new Map();
  for (const endpoint of endpoints) {
    const segments = endpoint.pathname.split('/');
    const key = endpoint.verb + ' ' + endpoint.pathname;
    if (!exactRoutes.has(key)) exactRoutes.set(key, []);
    exactRoutes.get(key).push(endpoint);
    if (segments.some(segment => segment.startsWith(':'))) {
      const bucket = endpoint.verb + ' ' + segments.length;
      if (!parameterizedRoutes.has(bucket)) parameterizedRoutes.set(bucket, []);
      parameterizedRoutes.get(bucket).push({ endpoint, segments });
    }
  }

  for (const request of requests) {
    const parts = request.route?.split('/');
    const exact = exactRoutes.get(request.verb + ' ' + request.route);
    const candidates = exact ?? (parameterizedRoutes.get(request.verb + ' ' + parts?.length) ?? [])
      .filter(({ segments }) => segments.every((segment, index) => segment.startsWith(':') ? Boolean(parts[index]) : segment === parts[index]))
      .map(({ endpoint }) => endpoint);
    if (candidates.length === 1) {
      const [{ node, details }] = candidates;
      link(request.node, node, 'matches HTTP method and path', request.ast, {
        ...request.details, ...details, http: node.name,
      });
    } else {
      request.node.note = candidates.length ? 'Multiple backend routes match this request.' :
        'No supported backend route could be resolved from the request URL.';
    }
  }

  const indexedNodes = [...nodes.values()].map(node => node.uiText ? { ...node, uiText: [...node.uiText] } : node);
  return { nodes: indexedNodes, edges: [...edges.values()], files: files.size,
    mobileRoots: roots.filter(isMobileRoot) };
}
