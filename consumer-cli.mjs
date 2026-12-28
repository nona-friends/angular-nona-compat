#!/usr/bin/env node
import { cp, lstat, mkdir, mkdtemp, readFile, writeFile, rm, copyFile, chmod } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve, dirname, relative, isAbsolute } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [major, sourceDirectory, entry, output, ...flags] = process.argv.slice(2)
const flag = flags.includes('--elf')
const workspace = flags.includes('--workspace')
const noBrowser = flags.includes('--no-platform-browser')
if (!['18','19','20','21','22'].includes(major) || !sourceDirectory || !entry ||
    !entry.endsWith('.ts') || entry.endsWith('.d.ts') || entry.includes('*') ||
    entry.split(/[/\\]/).includes('..') || !output ||
    flags.some(option => !['--elf', '--workspace', '--compact', '--no-platform-browser'].includes(option))) {
  throw Error('Usage: angular-nona-build <major> <source-dir> <entry.ts> <output> [--workspace] [--compact] [--no-platform-browser] [--elf]')
}
if (flag && (process.platform !== 'linux' || process.arch !== 'x64')) throw Error('ELF build requires Linux x64')
const consumer = process.cwd()
const root = new URL('./', import.meta.url)
const require = createRequire(resolve(consumer, 'package.json'))
const matrix = new URL('matrix/' + major + '/', root)
const manifest = JSON.parse(await readFile(new URL('package.json', matrix), 'utf8'))
for (const [name, version] of Object.entries({...manifest.dependencies, ...manifest.devDependencies})) {
  const installed = require(name + '/package.json').version
  if (installed !== version) throw Error(name + ': expected ' + version + ', found ' + installed)
}
// Every path is evaluated in the symlink-free staging copy. Treat both
// separator styles consistently before applying the source boundary.
function inside(source, directory, value, label) {
  if (typeof value !== 'string' || !value || /[\0:]/.test(value) || /^[/\\]/.test(value)) {
    throw Error(label + ' must be a relative path inside the source directory')
  }
  const file = resolve(directory, value.replaceAll('\\', '/'))
  const name = relative(source, file).replaceAll('\\', '/')
  if (isAbsolute(name) || name === '..' || name.startsWith('../')) {
    throw Error(label + ' outside source directory')
  }
  return file
}

function validObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid workspace ' + label)
  return value
}

async function workspaceMappings(source, ts) {
  // Parse JSONC as data. Never ask TypeScript to discover projects, load
  // plugins or resolve packages while following an extends chain.
  const visiting = new Set()
  const cache = new Map()
  async function load(file) {
    const key = ts.sys.useCaseSensitiveFileNames ? file : file.toLowerCase()
    if (visiting.has(key)) throw Error('Circular workspace extends: ' + relative(source, file))
    if (cache.has(key)) return cache.get(key)
    visiting.add(key)
    const directory = dirname(file)
    const parsed = ts.parseConfigFileTextToJson(file, await readFile(file, 'utf8'))
    if (parsed.error) {
      throw Error(relative(source, file) + ': ' + ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n'))
    }
    const config = validObject(parsed.config, 'config')
    const result = {}
    if (Object.hasOwn(config, 'extends')) {
      for (const parent of Array.isArray(config.extends) ? config.extends : [config.extends]) {
        if (typeof parent !== 'string' || !/^\.\.?[/\\]/.test(parent)) {
          throw Error('Workspace extends requires a relative config file')
        }
        const filename = parent.endsWith('.json') ? parent : parent + '.json'
        Object.assign(result, await load(inside(source, directory, filename, 'Workspace extends')))
      }
    }
    if (Object.hasOwn(config, 'compilerOptions')) {
      const options = validObject(config.compilerOptions, 'compilerOptions')
      if (Object.hasOwn(options, 'baseUrl')) {
        result.baseUrl = inside(source, directory, options.baseUrl, 'Workspace baseUrl')
      }
      if (Object.hasOwn(options, 'paths')) {
        result.paths = validObject(options.paths, 'paths')
        result.pathsDirectory = directory
      }
    }
    visiting.delete(key)
    cache.set(key, result)
    return result
  }

  const {baseUrl, pathsDirectory, paths = {}} = await load(resolve(source, 'tsconfig.json'))
  const mappings = new Map()
  for (const [alias, targets] of Object.entries(paths)) {
    const wildcard = alias.indexOf('*')
    const reserved = alias === 'angular-nona-compat' || alias.startsWith('angular-nona-compat/') ||
      (wildcard >= 0 && 'angular-nona-compat/'.startsWith(alias.slice(0, wildcard)))
    if (!alias || alias === '__proto__' || alias.includes('\\') || reserved ||
        !Array.isArray(targets) || !targets.length) {
      throw Error('Invalid workspace mapping for ' + alias)
    }
    const local = targets.map(target => {
      const file = inside(source, baseUrl ?? pathsDirectory, target, 'Workspace mapping for ' + alias)
      return relative(source, file).replaceAll('\\', '/')
    })
    mappings.set(alias, local)
  }
  return mappings
}

const staging = await mkdtemp(resolve(consumer, '.nona-build-'))
function run(command, args) {
  const result = spawnSync(command, args, {cwd:staging, stdio:'inherit'})
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(command + ' failed: ' + result.status)
}
try {
  const source = resolve(staging, 'src')
  await cp(resolve(consumer, sourceDirectory), source, {
    recursive: true,
    async filter(path) {
      if ((await lstat(path)).isSymbolicLink()) throw Error('Symlinks are unsupported in consumer source')
      return true
    }
  })
  const sourceEntry = inside(source, source, entry, 'Entry')
  if (!(await lstat(sourceEntry)).isFile()) throw Error('Entry must be a regular TypeScript file')
  const emittedEntry = relative(source, sourceEntry).replace(/\.ts$/, '.js')
  const compat = resolve(source, 'compat')
  await mkdir(compat)
  for (const name of ['tree.ts','runtime.ts','scene.ts','controls.ts','native.ts']) {
    await cp(new URL('src/' + name, root), resolve(compat, name))
  }
  await cp(new URL('scheduling.ts', matrix), resolve(compat, 'scheduling.ts'))
  const config = JSON.parse(await readFile(new URL('tsconfig.base.json', root), 'utf8'))
  // TypeScript follows explicit imports of this file, but it is never
  // a root file. A core-only consumer need not install Angular Forms.
  await cp(new URL('optional/forms.ts', root), resolve(compat, 'forms.ts'))
  config.exclude = ['src/compat/forms.ts']
  config.compilerOptions.paths = {
    'angular-nona-compat': ['./src/compat/native.ts'],
    'angular-nona-compat/forms': ['./src/compat/forms.ts'],
  }
  // ngc resolves source files. Its output retains bare workspace imports, which
  // must point at the compiled JS during bundling, never back at undecorated TS.
  const emittedPaths = {}
  if (workspace) {
    const mappings = await workspaceMappings(source, require('typescript'))
    Object.assign(config.compilerOptions, {module: 'ESNext', moduleResolution: 'Bundler'})
    for (const [alias, local] of mappings) {
      config.compilerOptions.paths[alias] = local.map(path => './src/' + path)
      emittedPaths[alias] = local.map(path => './aot/' + path.replace(/\.ts$/, '.js'))
    }
    await writeFile(resolve(staging, 'bundle.json'), JSON.stringify({compilerOptions: {paths: emittedPaths}}))
  }
  await writeFile(resolve(staging, 'tsconfig.json'), JSON.stringify(config))
  const compiler = require('@angular/compiler-cli/package.json')
  const ngc = resolve(dirname(require.resolve('@angular/compiler-cli/package.json')), compiler.bin.ngc)
  run(process.execPath, [ngc, '-p', 'tsconfig.json'])
  const {build} = require('esbuild')
  const compilerRequire = createRequire(require.resolve('@angular/compiler-cli/package.json'))
  const {transformAsync} = compilerRequire('@babel/core')
  const {default: linker} = await import(pathToFileURL(require.resolve('@angular/compiler-cli/linker/babel')).href)
  const linked = []
  const linkAngular = {
    name: 'angular-partial-linker',
    setup(build) {
      // Check imports after ngc has erased type-only references. Include
      // imports from linked libraries and all browser package subpaths.
      if (noBrowser) {
        build.onResolve({filter: /^@angular\/platform-browser(\/|$)/}, ({path}) => ({
          errors: [{text: 'Browser dependency rejected: ' + path}],
        }))
      }
      build.onLoad({filter: /\.[cm]?js$/}, async ({path}) => {
        if (!path.includes('node_modules')) return
        const contents = await readFile(path, 'utf8')
        if (!/\.ɵɵngDeclare(?:Component|Directive|Factory|Injectable|Injector|NgModule|Pipe|ClassMetadata)/.test(contents)) return
        const result = await transformAsync(contents, {
          filename: path, babelrc: false, configFile: false,
          compact: false, sourceMaps: false, plugins: [[linker, {linkerJitMode: false}]],
        })
        linked.push(path)
        return {contents: result.code, loader: 'js', resolveDir: dirname(path)}
      })
    },
  }
  const destination = resolve(consumer, output)
  const js = flag ? resolve(staging, 'out', major, 'probe.js') : destination
  const result = await build({
    ...(workspace ? {tsconfig: resolve(staging, 'bundle.json')} : {}),
    entryPoints: [resolve(staging, 'aot', emittedEntry)],
    outfile: js, write:false, bundle:true, platform:'neutral', mainFields:['module','main'], target:'es2020', format:'iife',
    alias: {
      'angular-nona-compat/forms': resolve(staging, 'aot/compat/forms.js'),
      'angular-nona-compat': resolve(staging, 'aot/compat/native.js'),
    },
    plugins: [linkAngular],
    minifyWhitespace: flags.includes('--compact'),
    define: {ngJitMode:'false', ngDevMode:'false', ngServerMode:'false'}, metafile:true
  })
  // Inspect resolved files too, including relative paths into a dependency.
  const inputs = Object.keys(result.metafile.inputs).map(path => path.replaceAll('\\', '/'))
  const forbidden = inputs.filter(path => /@angular\/(platform-browser-dynamic|platform-server|compiler)\/|zone\.js/.test(path))
  if (forbidden.length) throw Error('Unexpected runtime dependency: ' + forbidden.join(', '))
  const browser = inputs.find(path => /(?:^|\/)@angular\/platform-browser\//.test(path))
  if (noBrowser && browser) throw Error('Browser dependency rejected: ' + browser)
  // A failed dependency check must leave an existing output untouched.
  if (result.outputFiles.length !== 1) throw Error('Expected a single native bundle')
  await mkdir(dirname(js), {recursive:true})
  await writeFile(js, result.outputFiles[0].contents)
  if (flag) {
    run('bash', [fileURLToPath(new URL('ci/build-elf.sh', root)), major])
    await mkdir(dirname(destination), {recursive:true})
    await copyFile(resolve(staging, 'out', major, 'probe'), destination)
    await chmod(destination, 0o755)
  }
  console.log('PASS consumer bundle, Angular', manifest.dependencies['@angular/core'], 'linked libraries:', linked.length,
    'platform-browser:', browser ? 'present' : 'absent')
} finally {
  await rm(staging, {recursive:true, force:true})
}
