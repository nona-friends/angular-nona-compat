#!/usr/bin/env node
import { cp, lstat, mkdir, mkdtemp, readFile, writeFile, rm, copyFile, chmod } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve, basename, dirname, relative, isAbsolute } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [major, sourceDirectory, entry, output, ...flags] = process.argv.slice(2)
const flag = flags.includes('--elf')
const workspace = flags.includes('--workspace')
const noBrowser = flags.includes('--no-platform-browser')
if (!['18','19','20','21','22'].includes(major) || !sourceDirectory || !entry ||
    basename(entry) !== entry || !entry.endsWith('.ts') || !output ||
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
  const compat = resolve(source, 'compat')
  await mkdir(compat)
  for (const name of ['tree.ts','runtime.ts','scene.ts','controls.ts','native.ts']) {
    await cp(new URL('src/' + name, root), resolve(compat, name))
  }
  await cp(new URL('scheduling.ts', matrix), resolve(compat, 'scheduling.ts'))
  const config = JSON.parse(await readFile(new URL('tsconfig.base.json', root), 'utf8'))
  config.compilerOptions.paths = {'angular-nona-compat': ['./src/compat/native.ts']}
  // ngc resolves source files. Its output retains bare workspace imports, which
  // must point at the compiled JS during bundling, never back at undecorated TS.
  const emittedPaths = {}
  if (workspace) {
    const ts = require('typescript')
    const project = ts.readConfigFile(resolve(source, 'tsconfig.json'), ts.sys.readFile)
    if (project.error) throw Error(ts.flattenDiagnosticMessageText(project.error.messageText, '\n'))
    const {paths = {}, baseUrl = '.'} = project.config.compilerOptions ?? {}
    Object.assign(config.compilerOptions, {module: 'ESNext', moduleResolution: 'Bundler'})
    for (const [alias, targets] of Object.entries(paths)) {
      if (alias === 'angular-nona-compat' || !Array.isArray(targets) || !targets.length) {
        throw Error('Invalid workspace mapping for ' + alias)
      }
      const local = targets.map(target => {
        const name = relative(source, resolve(source, baseUrl, target)).replaceAll('\\', '/')
        if (isAbsolute(name) || name === '..' || name.startsWith('../')) {
          throw Error('Workspace mapping outside source directory: ' + alias)
        }
        return name
      })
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
    entryPoints: [resolve(staging, 'aot', entry.replace(/\.ts$/, '.js'))],
    outfile: js, write:false, bundle:true, platform:'neutral', mainFields:['module','main'], target:'es2020', format:'iife',
    alias: {'angular-nona-compat': resolve(staging, 'aot/compat/native.js')},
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
