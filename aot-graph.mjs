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
  const found = []
  if (!/\b(?:window|document|ipc|navigator|location|localStorage|sessionStorage|indexedDB|WebAssembly|Worker|XMLHttpRequest|HTMLElement|customElements)\b/.test(code)) return found
  babel.transformSync(code, {babelrc: false, configFile: false, code: false, ast: false,
    sourceType: 'unambiguous', plugins: [({types: t}) => ({visitor: {
      ReferencedIdentifier(path) {
        const name = path.node.name
        if (!hostName.test(name) || path.scope.getBinding(name)) return
        let key = name
        let cursor = path
        while ((t.isMemberExpression(cursor.parent) || t.isOptionalMemberExpression(cursor.parent))
          && cursor.parent.object === cursor.node) {
          key += cursor.parent.computed ? '[computed]' : '.' + cursor.parent.property.name
          cursor = cursor.parentPath
        }
        const {line, column} = path.node.loc.start
        found.push({module, line, column: column + 1, key})
      },
    }})]})
  return found
}

export async function inspectGraph({require, tools, aot, source, emitted, options, checkPackage, checkImport}, platform) {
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
        if (args.path === '@angular/platform-browser' || args.path.startsWith('@angular/platform-browser/')) {
          checkPackage(require.resolve('@angular/platform-browser/package.json'))
          if (platform && args.path === '@angular/platform-browser') return {path: platform.bridge}
        }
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
          return
        }
        if (platform && within(platform.directory, path)) return
        if (!within(join(tools, 'node_modules'), path)) throw Error('Dependency outside external tools')
        checkPackage(path)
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
  const modules = join(tools,'node_modules')
  for (const [input, metadata] of Object.entries(result.metafile.inputs)) {
    const importer = resolve(tools,input)
    if (!within(modules,importer)) continue
    for (const edge of metadata.imports) {
      if (edge.external || !edge.original || edge.original.startsWith('.')) continue
      const file = resolve(tools,edge.path)
      if (within(modules,file)) checkImport(importer,edge.original,file)
    }
  }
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
  for (const file of application) {
    if (/\.[cm]?js$/.test(file)) globals.push(...globalUses(babel, readFileSync(file, 'utf8'), display(file)))
  }
  externalImports.sort((a, b) => a.module.localeCompare(b.module) || a.specifier.localeCompare(b.specifier))
  return {applicationModules: application.length, dependencies: inputs.length - application.length,
    partialLibraries: partialLibraries.sort((a, b) => a.module.localeCompare(b.module)),
    externalImports, globals, jsWarnings: result.warnings.length}
}
