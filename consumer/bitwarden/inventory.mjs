import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { posix, resolve } from 'node:path';
import { buildCoverage } from './coverage.mjs';

const revision = '6fdd01bf2bdcee11012e77942ebdff66062b3296';
const desktop = 'apps/desktop/src';
const routeFile = desktop + '/app/app-routing.module.ts';
const settingsDirectory = desktop + '/app/accounts/settings';
const settingsRoutes = settingsDirectory + '/settings.routes.ts';
const authFile = 'libs/angular/src/auth/constants/auth-route.constant.ts';
const scopeFile = 'libs/vault/src/models/vault-scope.ts';
const importFile = 'libs/importer/src/components/import-destination/import-destination-route.ts';

if (process.argv.length !== 3) throw Error('Usage: node inventory.mjs <bitwarden/clients checkout>');
const cwd = resolve(process.argv[2]);

function git(...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trimEnd();
}

if (git('rev-parse', 'HEAD') !== revision) throw Error('Expected bitwarden/clients at ' + revision);
if (git('status', '--porcelain', '--untracked-files=all', '--', 'apps/desktop')) {
  throw Error('Desktop has local changes. Use a clean checkout.');
}

// Inspect the pinned source statically, without installing or executing upstream code.
const tracked = new Set(git('ls-tree', '-r', '--name-only', revision, '--', desktop).split('\n'));
const files = [...tracked].filter(file =>
  file.endsWith('.ts') && !/(?:\.spec|\.test|\.stories|-story|\.d)\.ts$/.test(file)
);
const sources = new Map(files.map(file => [file, readFileSync(resolve(cwd, file), 'utf8').replaceAll('\r\n', '\n')]));

const components = [];
const platformImports = new Map();
const refs = { ipc: [], browser: [] };
for (const [file, source] of sources) {
  if ([...source.matchAll(/^@Component\(/gm)].length > 1) {
    throw Error('Multiple components require an explicit mapping in ' + file);
  }
  const component = source.match(/^@Component\(\{([\s\S]*?)^\}\)\s*export class (\w+)/m);
  if (component) {
    const template = component[1].match(/\btemplateUrl:\s*"([^"]+)"/)?.[1];
    const templateFile = template && posix.join(posix.dirname(file), template);
    if (templateFile && !tracked.has(templateFile)) throw Error('Missing template ' + templateFile);
    components.push({
      name: component[2],
      file,
      selector: component[1].match(/\bselector:\s*"([^"]+)"/)?.[1] ?? null,
      template: templateFile ?? 'inline',
    });
  } else if (/^@Component\(/m.test(source)) {
    throw Error('Unrecognized Angular component in ' + file);
  }

  const imports = source.matchAll(/(?:\bfrom\s+|\b(?:import|require)\s*\(?\s*)["']([^"']+)["']/g);
  for (const [, name] of imports) {
    if (!isBuiltin(name) && !/^(?:electron(?:$|-)|@angular\/(?:platform-|cdk\/|router)|@bitwarden\/(?:desktop-napi|sdk-internal)|zone\.js)/.test(name)) continue;
    if (!platformImports.has(name)) platformImports.set(name, new Set());
    platformImports.get(name).add(file);
  }
  if (/\bipc\./.test(source)) refs.ipc.push(file);
  if (/\b(?:window|document|navigator|localStorage|sessionStorage)\./.test(source)) refs.browser.push(file);
}

// Resolve the literal route expressions in this revision. Reject unfamiliar syntax instead
// of silently dropping routes when the upstream structure changes.
const constants = new Map();
function routeValue(expression) {
  const literal = expression.match(/^["\x60](.*)["\x60]$/);
  if (literal) return literal[1].replace(/\$\{(\w+)\}/g, (_, key) => routeValue(key));
  if (!constants.has(expression)) throw Error('Unknown route expression ' + expression);
  return constants.get(expression);
}
const auth = git('show', revision + ':' + authFile);
for (const [, key, value] of auth.matchAll(/^  (\w+): "([^"]+)",/gm)) constants.set('AuthRoute.' + key, value);
for (const file of [scopeFile, importFile]) {
  const source = git('show', revision + ':' + file);
  for (const [, key, value] of source.matchAll(/^export const ([A-Z_]+) = (["\x60].*["\x60]);$/gm)) {
    constants.set(key, routeValue(value));
  }
}

const routes = [];
const parents = [];
const routeLines = sources.get(routeFile).split('\n');
const declarations = [];
for (const [index, line] of routeLines.entries()) {
  const path = line.match(/^( *\{? *)path:\s*([^,]+),/);
  if (path) declarations.push({ index, indent: path[1].length, segment: routeValue(path[2]) });
}

const pages = [...sources.get(settingsDirectory + '/settings-pages.ts').matchAll(/^    id: "([^"]+)",/gm)];
const settings = sources.get(settingsRoutes);
const settingsComponent = settings.match(/component: (\w+),/)?.[1];
if (!pages.length || !settingsComponent || !settings.includes('redirectTo: SETTINGS_PAGES[0].id') ||
    !settings.includes('path: page.id')) throw Error('Unexpected settings routes');
const lazyTargets = new Map();

for (const [i, declaration] of declarations.entries()) {
  const { index, indent, segment } = declaration;
  while (parents.length && parents.at(-1).indent >= indent) parents.pop();
  const path = posix.join(parents.at(-1)?.path ?? '/', segment);
  parents.push({ indent, path });
  const block = routeLines.slice(index, declarations[i + 1]?.index).join('\n');
  const lazy = block.match(/\bmod\.(\w+Component)/)?.[1];
  if (block.includes('loadComponent:') || lazy) {
    const target = block.match(/\bloadComponent:\s*\(\)\s*=>\s*import\("(\.\/[^"]+)"\)\.then\(\s*\(mod\) => mod\.(\w+Component),?\s*\)/);
    if (!target || target[2] !== lazy) throw Error('Unexpected lazy route at line ' + (index + 1));
    lazyTargets.set(index + 1, posix.join(posix.dirname(routeFile), target[1] + '.ts'));
  }
  const component = lazy ?? block.match(/\bcomponent:\s*(\w+)/)?.[1];
  const route = {
    file: routeFile, line: index + 1, path, segment,
    outlet: block.match(/\boutlet: "([^"]+)"/)?.[1] ?? 'primary',
    component: component ?? null,
    lazy: Boolean(lazy),
    guards: [...block.matchAll(/\b(canActivate|canDeactivate|canMatch):\s*\[([^\]]*)\]/g)]
      .map(([, kind, body]) => ({ kind, expression: body.replace(/\s+/g, ' ').trim() })),
  };
  routes.push(route);
  if (block.includes('children: SETTINGS_ROUTES')) {
    routes.push({ file: settingsRoutes, path, segment: '', redirectTo: pages[0][1], outlet: 'primary' });
    for (const [, id] of pages) {
      routes.push({ file: settingsRoutes, path: posix.join(path, id), segment: id,
        component: settingsComponent, outlet: 'primary' });
    }
  }
}

const componentPaths = new Map(components.map(({ name, file }) => [name, file]));
const external = new Set(routes.map(route => route.component).filter(name => name && !componentPaths.has(name)));
if (external.size) {
  const pattern = '^export class (' + [...external].join('|') + ')[[:space:]]';
  const definitions = git('grep', '--threads=1', '-E', pattern, revision, '--', 'libs/**/*.ts');
  for (const line of definitions.split('\n')) {
    const [, file, name] = line.match(/^[a-f0-9]+:([^:]+):export class (\w+)/);
    if (componentPaths.has(name)) throw Error('Ambiguous route component ' + name);
    componentPaths.set(name, file);
  }
}
for (const route of routes) {
  if (!route.component) continue;
  route.componentFile = componentPaths.get(route.component);
  if (!route.componentFile) throw Error('Missing component source for ' + route.component);
  if (route.lazy && lazyTargets.get(route.line) !== route.componentFile) {
    throw Error('Lazy component does not match its import at line ' + route.line);
  }
}

if (components.length !== 47 || componentPaths.size !== components.length + external.size ||
    declarations.length !== 76 || routes.length !== 79 || lazyTargets.size !== 3 ||
    (sources.get(routeFile).match(/\bloadComponent\s*:/g) ?? []).length !== lazyTargets.size ||
    /\bloadChildren\s*:/.test(sources.get(routeFile))) {
  throw Error('Unexpected component or route count in the pinned Desktop sources');
}

const dependencies = [...platformImports.keys()].sort().map(module => ({
  module,
  files: [...platformImports.get(module)],
}));
const inventory = {
  repository: 'https://github.com/bitwarden/clients',
  revision,
  scope: 'Desktop source excluding tests, stories and declarations. Includes external routed component paths.',
  evidence: 'Static inventory only. Route declarations include layouts, named outlets, guards and settings redirects. No runtime or port coverage inferred.',
  counts: { typescriptFiles: files.length, desktopComponents: components.length,
    routeDeclarations: declarations.length, routesIncludingSettings: routes.length,
    externalRouteComponents: external.size },
  components,
  routes,
  coverage: buildCoverage(routes, componentPaths),
  platform: {
    scope: 'Selected import references including type-only imports, plus lexical IPC and browser global references. Transitive dependencies are outside the scan.',
    dependencies,
    references: refs,
  },
  unverified: [
    'Route guards, redirects, navigation and feature flags',
    'Account authentication, vault unlock, key management and synchronization',
    'Desktop IPC, native services, passkeys, autofill and biometrics',
    'Component behavior, rendering and interaction parity',
  ],
};
process.stdout.write(JSON.stringify(inventory, null, 2) + '\n');
