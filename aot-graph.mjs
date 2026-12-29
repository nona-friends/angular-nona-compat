import {readFileSync} from 'node:fs'
import {isBuiltin} from 'node:module'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {pathToFileURL} from 'node:url'

const slash = file => file.split(sep).join('/')
function within(root, file) {
  const path = relative(root, file)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

// TypeScript paths survive compilation. Resolve aliases only against emitted
// JS. Sending them back to .ts would bypass Angular's template compiler.
export function emittedOptions(options, source, aot) {
  const paths = Object.create(null)
  const projected = {paths}
  if (options.baseUrl !== undefined) {
    if (!within(source, options.baseUrl)) throw Error('TS baseUrl outside workspace')
    projected.baseUrl = slash(join(aot, relative(source, options.baseUrl)))
  }
  for (const [alias, targets] of Object.entries(options.paths ?? {})) {
    paths[alias] = targets.map(target => {
      const absolute = resolve(options.baseUrl ?? options.pathsBasePath ?? source, target)
      if (!within(source, absolute)) throw Error('Alias outside workspace: ' + alias)
      return slash(join(aot, relative(source, absolute))).replace(/\.ts$/, '.js')
    })
  }
  return projected
}

export function declarationCount(babel, ast) {
  const t = babel.types
  let calls = 0
  t.traverseFast(ast, node => {
    if (!t.isCallExpression(node)) return
    const fn = t.isMemberExpression(node.callee) ? node.callee.property : node.callee
    if (t.isIdentifier(fn) && /^ɵɵngDeclare[A-Z]/.test(fn.name)) calls++
  })
  return calls
}

export function platformImport(name) {
  if (isBuiltin(name)) return 'node'
  if (/^(?:electron|zone\.js|@angular\/(?:platform-browser(?:-dynamic)?|platform-server|compiler))(?:\/|$)/.test(name)) {
    return 'platform'
  }
  if (/\.(?:css|s[ac]ss|less)$/.test(name)) return 'stylesheet'
  if (/\.(?:wasm|node)$/.test(name)) return 'binary'
}

// This is a conservative inventory of free references in participating
// modules. Binding names, strings and object property names are not globals.
const hostName = /^(?:window|document|ipc|navigator|location|localStorage|sessionStorage|indexedDB|WebAssembly|Worker|XMLHttpRequest|HTMLElement|customElements)$/
export function globalUses(babel, code, module) {
  return hostReferences(babel, code, module).globals
}

const timer = /^(?:set|clear)(?:Timeout|Interval)$/

function dimensionRead(t, path) {
  const {node,parent} = path
  if (!path.isReferenced() || t.isUpdateExpression(parent) ||
      t.isUnaryExpression(parent, {operator:'delete'})) return false
  if (t.isForXStatement(parent) && parent.left === node) return false
  if (t.isObjectProperty(parent) && parent.value === node && path.parentPath.parentPath.isObjectPattern()) return false
  if (t.isArrayPattern(parent) || t.isRestElement(parent)) return false
  return parent.callee !== node && parent.tag !== node
}

// A browser test is not generally a viewport test. Accept only a positive
// guard dedicated to a resize listener. A setup block may allocate a signal
// and call the same bound method once to initialize its dimensions.
function resizeGuard(t, path) {
  const unary = path.parentPath
  if (!unary.isUnaryExpression({operator:'typeof'})) return false
  const test = unary.parentPath
  const branch = test.parentPath
  if (!test.isBinaryExpression({operator:'!=='}) || test.node.left !== unary.node ||
      !t.isStringLiteral(test.node.right,{value:'undefined'}) ||
      !branch.isIfStatement() || branch.node.test !== test.node || branch.node.alternate) return false

  const body = branch.node.consequent
  const lines = t.isBlockStatement(body) ? body.body : [body]
  if (!lines.length || lines.length > 3 || !lines.every(line => t.isExpressionStatement(line))) return false
  const listen = lines.at(-1).expression
  const member = (node, key) => t.isMemberExpression(node) && !node.computed &&
    t.isIdentifier(node.property) && (!key || node.property.name === key)
  const own = node => member(node) && t.isThisExpression(node.object)
  if (!t.isCallExpression(listen) || !member(listen.callee,'addEventListener') ||
      !t.isIdentifier(listen.callee.object,{name:'window'}) ||
      !t.isStringLiteral(listen.arguments[0],{value:'resize'})) return false
  const [,callback,options] = listen.arguments
  if (lines.length === 1) return listen.arguments.length === 2 &&
    (t.isIdentifier(callback) || own(callback) || t.isFunctionExpression(callback) || t.isArrowFunctionExpression(callback))

  const initial = lines.at(-2).expression
  if (!t.isCallExpression(initial) || !own(initial.callee) || initial.arguments.length ||
      !t.isCallExpression(callback) || !member(callback.callee,'bind') ||
      !own(callback.callee.object) || initial.callee.property.name !== callback.callee.object.property.name ||
      callback.arguments.length !== 1 || !t.isThisExpression(callback.arguments[0])) return false
  if (lines.length === 2) return listen.arguments.length === 2

  const assignment = lines[0].expression
  if (!t.isAssignmentExpression(assignment,{operator:'='}) || !own(assignment.left) ||
      !t.isNewExpression(assignment.right) || assignment.right.arguments.length ||
      !t.isIdentifier(assignment.right.callee,{name:'AbortController'}) || path.scope.getBinding('AbortController') ||
      listen.arguments.length !== 3 || !t.isObjectExpression(options) || options.properties.length !== 1) return false
  const signal = options.properties[0]
  return t.isObjectProperty(signal) && !signal.computed && t.isIdentifier(signal.key,{name:'signal'}) &&
    member(signal.value,'signal') && own(signal.value.object) &&
    assignment.left.property.name === signal.value.object.property.name
}

// Both passes use the same AST check. A reference alone does not imply a
// call. In particular, leave optional access, writes and aliases unresolved.
export function hostReferences(babel, code, module, imports) {
  const found = []
  const timerCalls = []
  const edits = []
  const result = {globals:found, timerCalls, code}
  if (!/\b(?:window|document|ipc|navigator|location|localStorage|sessionStorage|indexedDB|WebAssembly|Worker|XMLHttpRequest|HTMLElement|customElements|globalThis|(?:set|clear)(?:Timeout|Interval))\b|\\u/.test(code)) return result
  const ast = babel.parseSync(code, {babelrc:false, configFile:false, sourceType:'unambiguous'})
  const t = babel.types
  const aliases = new Map()
  babel.traverse(ast, {
    ReferencedIdentifier(path) {
      const name = path.node.name
      if (!(hostName.test(name) || timer.test(name) || name === 'globalThis') || path.scope.getBinding(name)) return
      let key = name
      let cursor = path
      while ((t.isMemberExpression(cursor.parent) || t.isOptionalMemberExpression(cursor.parent))
        && cursor.parent.object === cursor.node) {
        key += cursor.parent.computed ? '[computed]' : '.' + cursor.parent.property.name
        cursor = cursor.parentPath
      }
      const {line, column} = path.node.loc.start
      const site = {module, line, column: column + 1, key}
      const method = cursor === path ? name : cursor.node.property.name
      const direct = cursor === path || ((name === 'window' || name === 'globalThis') &&
        cursor.node.object === path.node && t.isMemberExpression(cursor.node) && !cursor.node.computed)
      const call = t.isCallExpression(cursor.parent) && cursor.parent.callee === cursor.node
      if (direct && timer.test(method) && call) {
        site.adapter = 'timer'
        timerCalls.push(site)
      }
      if (name === 'window' && direct) {
        const parent = cursor.parent
        if (cursor === path && resizeGuard(t, path)) {
          site.adapter = 'viewport'
          site.guard = true
        }
        const dimension = method === 'innerWidth' || method === 'innerHeight'
        if (dimension && dimensionRead(t, cursor)) {
          site.adapter = 'viewport'
        }
        if (call && (method === 'addEventListener' || method === 'removeEventListener') &&
            t.isStringLiteral(parent.arguments[0], {value:'resize'})) {
          site.adapter = 'viewport'
        }
      }
      if (site.adapter && imports) {
        const exported = site.adapter === 'timer' ? 'timers' : 'viewport'
        if (!aliases.has(exported)) {
          const hint = exported === 'timers' ? 'nativeTimers' : 'nativeViewport'
          aliases.set(exported, path.scope.getProgramParent().generateUidIdentifier(hint).name)
        }
        const replacement = aliases.get(exported) + (site.guard ? '' : '.' + method)
        edits.push([cursor.node.start, cursor.node.end, replacement])
      }
      if (hostName.test(name)) found.push(site)
      if (!site.adapter && timer.test(name)) found.push(site)
      if (!site.adapter && name === 'globalThis') {
        const access = path.parent
        if (t.isUnaryExpression(access, {operator:'typeof'})) return
        if (access.object !== path.node || !access.property) {
          // A detached receiver could escape this module's timer pool.
          found.push(site)
        } else {
          const first = access.computed ? access.property.value : access.property.name
          if (first === undefined || first === 'globalThis' || timer.test(first) || hostName.test(first)) found.push(site)
        }
      }
    },
  })
  if (edits.length) {
    // Report locations in the original, pre-link AOT files. The import is
    // hoisted by ESM even when it follows the last statement of the module.
    for (const [start,end,replacement] of edits.sort((a,b) => b[0]-a[0])) {
      code = code.slice(0,start) + replacement + code.slice(end)
    }
    for (const [name,alias] of aliases) {
      if (!imports[name]) throw Error('Missing host link for ' + name)
      code += '\nimport { ' + name + ' as ' + alias + ' } from ' + JSON.stringify(imports[name]) + ';\n'
    }
    result.code = code
  }
  return result
}

export async function inspectGraph({require, tools, aot, source, emitted, options}, platform) {
  const {build} = require('esbuild')
  const babel = require('@babel/core')
  const linker = (await import(pathToFileURL(require.resolve('@angular/compiler-cli/linker/babel')).href)).default
  const partialLibraries = []
  const externalImports = []
  const display = file => {
    if (!within(tools, file)) throw Error('Unexpected import outside the toolchain')
    return within(aot, file) ? slash(relative(aot, file)) : slash(relative(tools, file))
  }
  const result = await build({
    absWorkingDir: tools,
    tsconfigRaw: {compilerOptions: emittedOptions(options, source, aot)},
    entryPoints: [join(aot, emitted)], write: false, bundle: true, metafile: true,
    platform: 'neutral', target: platform ? 'es2020' : 'es2022',
    format: platform ? 'iife' : 'esm', mainFields: ['module', 'main'],
    minifyWhitespace: !!platform,
    inject: platform?.polyfill ? [platform.polyfill] : [],
    define: {ngJitMode: 'false', ngDevMode: 'false', ngServerMode: 'false'},
    plugins: [{name: 'inspect-angular-aot', setup(ctx) {
      ctx.onResolve({filter: /.*/}, args => {
        if (/^(?:angular-nona-compat(?:\/|$)|nona:|native-platform:)/.test(args.path)) {
          throw Error('Unexpected native import in ' + display(args.importer) + ': ' + args.path)
        }
        if (platform && args.path === '@angular/platform-browser') return {path: platform.bridge}
        if (platform?.zone && args.path === 'zone.js' && args.kind === 'import-statement') return {path: platform.zone}
        const kind = platformImport(args.path)
        if (!kind) return
        if (platform) throw Error('Unsupported runtime import ' + args.path + ' in ' + display(args.importer))
        externalImports.push({module: display(args.importer), specifier: args.path, kind})
        // Record, never replace with empty modules. This graph is not executable.
        return {path: args.path, external: true}
      })
      ctx.onLoad({filter: /.*/}, async ({path}) => {
        if (within(aot, path)) {
          if (platform && !platform.zone && /\.[cm]?js$/.test(path)) {
            const code = readFileSync(path, 'utf8')
            if (code.includes('provideZoneChangeDetection')) {
              const ast = babel.parseSync(code, {configFile:false, babelrc:false, sourceType:'module'})
              for (const stmt of ast.program.body) {
                if (stmt.type !== 'ImportDeclaration' || stmt.source.value !== '@angular/core') continue
                if (stmt.specifiers.some(s => s.imported?.name === 'provideZoneChangeDetection')) {
                  throw Error(display(path) + ':' + stmt.loc.start.line + ': provideZoneChangeDetection requires Zone.js')
                }
              }
            }
          }
          if (platform && /\.[cm]?js$/.test(path)) {
            const entry = platform.entryCode !== undefined && path === join(aot,emitted)
            if (!entry && !platform.hostModules.has(display(path))) return
            const code = entry ? platform.entryCode : readFileSync(path, 'utf8')
            const linked = hostReferences(babel, code, display(path), {
              timers:slash(join(platform.directory,'workspace/timers.js')),
              viewport:slash(join(platform.directory,'workspace/viewport.js')),
            })
            if (linked.globals.some(site => !site.adapter)) throw Error('Unresolved host access in ' + display(path))
            return {contents:linked.code, loader:'js', resolveDir:dirname(path)}
          }
          return
        }
        if (platform && within(platform.directory, path)) return
        if (!within(join(tools, 'node_modules'), path)) throw Error('Dependency outside external tools')
        if (!/\.[cm]?js$/.test(path)) return
        const code = readFileSync(path, 'utf8')
        if (!code.includes('ɵɵngDeclare')) return
        const config = {filename: path, configFile: false, babelrc: false}
        const ast = babel.parseSync(code, config)
        const declarations = declarationCount(babel, ast)
        if (!declarations) return
        const transformed = await babel.transformFromAstAsync(ast, code, {
          ...config, ast: true, cloneInputAst: false, compact: false,
          sourceMaps: false, plugins: [[linker, {linkerJitMode: false}]],
        })
        if (declarationCount(babel, transformed.ast)) throw Error('Unlinked Angular declarations: ' + display(path))
        partialLibraries.push({module: display(path), declarations})
        return {loader: 'js', resolveDir: dirname(path), contents: transformed.code}
      })
    }}],
  })
  const inputs = Object.keys(result.metafile.inputs).map(p => resolve(tools, p)).sort()
  const application = inputs.filter(file => within(aot, file))
  if (!application.includes(join(aot, emitted))) throw Error('AOT entry missing from JS graph')
  if (platform) {
    if (!inputs.includes(platform.bridge)) throw Error('Missing native bootstrap from @angular/platform-browser')
    const dependencies = inputs.filter(file => within(join(tools, 'node_modules'), file)).map(display)
    if (!dependencies.some(p => p.startsWith('node_modules/@angular/core/'))) throw Error('Missing Angular runtime')
    const allowedZone = platform.zone && display(platform.zone)
    if (allowedZone && !dependencies.includes(allowedZone)) throw Error('Missing zone.js runtime')
    const forbidden = dependencies.find(p => p !== allowedZone &&
      /node_modules\/(?:electron|zone\.js|@angular\/(?:platform-browser[^/]*|compiler|platform-server))\//.test(p))
    if (forbidden) throw Error('Forbidden native dependency: ' + forbidden)
    if (result.outputFiles.length !== 1 || Object.values(result.metafile.outputs).some(o => o.imports.length)) {
      throw Error('Native JS must be self-contained')
    }
    return {code: result.outputFiles[0].text, dependencies, application: application.map(display)}
  }
  const globals = []
  const timerCalls = []
  for (const file of application) {
    if (!/\.[cm]?js$/.test(file)) continue
    const refs = hostReferences(babel, readFileSync(file,'utf8'), display(file))
    globals.push(...refs.globals)
    timerCalls.push(...refs.timerCalls)
  }
  externalImports.sort((a, b) => a.module.localeCompare(b.module) || a.specifier.localeCompare(b.specifier))
  return {applicationModules: application.length, dependencies: inputs.length - application.length,
    partialLibraries: partialLibraries.sort((a, b) => a.module.localeCompare(b.module)),
    externalImports, globals, timerCalls, jsWarnings: result.warnings.length}
}
