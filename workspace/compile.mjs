import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, readSync,
  realpathSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {parseArgs} from 'node:util'
import {inspectGraph} from '../aot-graph.mjs'

// Check existing installations, caches and previous builds without copying
// them into the compiler input. Hash link targets as text, never traverse
// package manager links into external directories.
export function unstagedDigest() {
  const digest = createHash('sha256')
  let buffer
  function visit(path, item) {
    digest.update(path + '\0')
    if (item.isSymbolicLink()) digest.update('link\0' + readlinkSync(path) + '\0')
    else if (item.isDirectory()) {
      digest.update('dir\0')
      for (const child of readdirSync(path,{withFileTypes:true})
        .sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        visit(join(path,child.name),child)
      }
    } else if (item.isFile()) {
      buffer ??= Buffer.allocUnsafe(256 * 1024)
      const file = createHash('sha256')
      const fd = openSync(path,'r')
      try {
        for (;;) {
          const size = readSync(fd,buffer)
          if (!size) break
          file.update(buffer.subarray(0,size))
        }
      } finally { closeSync(fd) }
      digest.update('file\0').update(file.digest())
    } else throw Error('Unsupported workspace file type: ' + path)
  }
  return {visit, finish: () => digest.digest('hex')}
}

function buildOptions(build) {
  const selected = build?.defaultConfiguration
  const config = selected ? build.configurations?.[selected] : {}
  if (!config || (selected && !Object.hasOwn(build.configurations, selected))) {
    throw Error('angular.json: missing default configuration ' + selected)
  }
  return {...build?.options, ...config}
}

export function nativeOptions(build) {
  const options = buildOptions(build)
  for (const key of ['fileReplacements', 'define', 'externalDependencies', 'loader']) {
    if (Object.keys(options[key] ?? {}).length) {
      throw Error('angular.json: unsupported ' + key + ' in ' + (build?.defaultConfiguration ?? 'build.options'))
    }
  }
  return options
}

// Validate each config as TypeScript loads it, before resolving its parents.
// The generated wrapper is the sole config allowed outside the staged copy.
function configReader(ts, source, wrapper, inside) {
  return file => {
    if (resolve(file) === wrapper) return ts.sys.readFile(file)
    if (!inside(source,file)) throw Error('TS configuration outside workspace: ' + file)
    const text = ts.sys.readFile(file)
    if (text === undefined) return
    const parsed = ts.parseConfigFileTextToJson(file,text)
    const label = relative(source,file)
    if (parsed.error) throw Error(label + ': ' + ts.flattenDiagnosticMessageText(parsed.error.messageText,'\n'))
    const bases = parsed.config?.extends
    if (bases !== undefined) {
      for (const parent of Array.isArray(bases) ? bases : [bases]) {
        if (typeof parent !== 'string' || !/^\.\.?[/\\]/.test(parent)) {
          throw Error(label + ': extends requires a relative configuration path')
        }
        if (!inside(source,resolve(dirname(file),parent))) {
          throw Error(label + ': extends outside workspace: ' + parent)
        }
      }
    }
    return text
  }
}

// Resolve the exact npm lock key, including a nested installation. A check
// against only the top-level package can miss the version actually bundled.
function packageChecks(tools, lock, read) {
  const checked = new Set()
  function packageKey(file) {
    const parts = relative(tools,file).split(sep)
    const index = parts.lastIndexOf('node_modules') + 1
    if (parts[0] !== 'node_modules' || !parts[index]) throw Error('Expected an installed npm dependency')
    return parts.slice(0,index + (parts[index].startsWith('@') ? 2 : 1)).join('/')
  }
  function checkPackage(file) {
    const key = packageKey(file)
    if (checked.has(key)) return
    const version = lock[key]?.version
    if (!version) throw Error('Missing application lock entry for ' + key)
    const actual = read(join(tools,key,'package.json')).version
    if (version !== actual) throw Error(key + ': expected ' + version + ', installed ' + actual)
    checked.add(key)
  }
  function checkImport(importer, request, file) {
    // An installed root version can match its own lock entry but still be
    // the wrong one for a dependency with an importer-local installation.
    const actual = packageKey(file)
    const name = actual.slice(actual.lastIndexOf('node_modules/') + 'node_modules/'.length)
    if (request !== name && !request.startsWith(name + '/')) return
    let owner = packageKey(importer)
    while (owner) {
      const expected = owner + '/node_modules/' + name
      if (expected === actual) return
      if (lock[expected]) throw Error('Expected ' + expected + ', resolved ' + actual)
      owner = owner.slice(0, Math.max(0,owner.lastIndexOf('/node_modules/')))
    }
  }
  return {checkPackage, checkImport}
}

export async function runWorkspace(native) {
  const {positionals, values} = parseArgs({allowPositionals: true, options: {
    project: {type: 'string'}, tsconfig: {type: 'string'},
    ...(native ? {elf: {type: 'boolean'}, 'skip-script': {type: 'string', multiple: true}} : {}),
  }})
  const [workspace, destination] = positionals
  if (positionals.length !== 2 || !/^[a-zA-Z0-9][\w.-]*$/.test(destination)) {
    throw Error('Usage: ' + (native ? 'angular-nona' : 'angular-nona-inspect') +
      ' <workspace> <new-folder-name> [--project name] [--tsconfig file]' + (native ? ' [--elf] [--skip-script path]' : ''))
  }
  if (values.elf && (process.platform !== 'linux' || process.arch !== 'x64')) throw Error('ELF build requires Linux x64')
  const tools = realpathSync('.')
  const app = realpathSync(workspace)
  const output = join(tools, destination)
  const source = join(output, 'source')
  const aot = join(output, 'aot')
  const require = createRequire(join(tools, 'package.json'))
  const ts = require('typescript')
  const read = path => JSON.parse(readFileSync(path, 'utf8'))
  const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', {flag: 'wx'})
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  function inside(root, file) {
    const name = relative(root, file)
    return name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name)
  }
  if (inside(app, tools) || inside(app, output) || existsSync(output)) {
    throw Error('Choose a new output folder outside the application')
  }
  function local(file) {
    if (!file || isAbsolute(file) || !inside(source, resolve(source, file))) {
      throw Error('Expected a file in this workspace: ' + file)
    }
    return relative(source, resolve(source, file)).split(sep).join('/')
  }

  // Type-only imports disappear before esbuild sees them. Reject them while
  // copying the workspace, including re-exports and ambient declarations.
  function checkImports(file, bytes) {
    if (!/\.[cm]?[jt]sx?$/i.test(file)) return
    const code = bytes.toString('utf8')
    if (!/angular-nona-compat|nona:|native-platform:|\\[ux]/.test(code)) return
    const info = ts.preProcessFile(code, true, true)
    for (const ref of [...info.importedFiles, ...info.typeReferenceDirectives]) {
      if (/^(?:angular-nona-compat(?:\/|$)|nona:|native-platform:)/.test(ref.fileName)) {
        const line = code.slice(0, ref.pos).split('\n').length
        throw Error(file + ':' + line + ': unexpected native import ' + ref.fileName)
      }
    }
  }

  // Angular runs against a byte-for-byte staging copy. No node_modules from the
  // application or package scripts are used. Check additions as well as edits.
  function snapshot(copy) {
    const digest = createHash('sha256')
    const unstaged = unstagedDigest()
    let count = 0
    function visit(dir) {
      if (copy) mkdirSync(join(source, dir))
      for (const item of readdirSync(join(app, dir), {withFileTypes: true})
        .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        if (item.name === '.git') continue
        const path = dir + item.name
        if (['node_modules', '.angular', 'dist'].includes(item.name)) {
          unstaged.visit(join(app,path),item)
          continue
        }
        digest.update(path + '\0')
        if (item.isDirectory()) visit(path + '/')
        else {
          if (!item.isFile()) throw Error('Unsupported workspace file type: ' + path)
          const bytes = readFileSync(join(app, path))
          if (copy) {
            checkImports(path, bytes)
            writeFileSync(join(source, path), bytes, {flag: 'wx'})
          }
          if (hash(readFileSync(join(source, path))) !== hash(bytes)) throw Error('Changed staged input: ' + path)
          digest.update(hash(bytes))
          count++
        }
      }
    }
    visit('')
    return {input:{count, sha256:digest.digest('hex')}, unstaged:unstaged.finish()}
  }

  mkdirSync(output)
  let before, report, result
  try {
    before = snapshot(true)
    const projects = Object.entries(read(join(source, 'angular.json')).projects)
      .filter(([key, p]) => p.projectType === 'application' && (!values.project || values.project === key))
    if (projects.length !== 1) throw Error('Select one Angular application with --project')
    const [name, project] = projects[0]
    const build = (project.architect ?? project.targets)?.build
    const options = native ? nativeOptions(build) : buildOptions(build)
    const entry = local(options.browser ?? options.main)
    const config = local(values.tsconfig ?? options.tsConfig)
    if (!entry.endsWith('.ts') || entry.endsWith('.d.ts')) throw Error('Expected Angular TypeScript entry')
    const lock = read(join(source, 'package-lock.json')).packages
    const versions = {}
    for (const dep of ['@angular/core', '@angular/compiler', '@angular/compiler-cli', 'typescript']) {
      const actual = require(dep + '/package.json').version
      const pinned = lock['node_modules/' + dep]?.version
      if (pinned !== actual) throw Error(dep + ': expected ' + pinned + ', installed ' + actual)
      versions[dep] = actual
    }
    const root = read(join(source, 'package.json'))
    for (const deps of [root.dependencies, root.devDependencies, root.optionalDependencies, root.peerDependencies]) {
      if (Object.hasOwn(deps ?? {}, 'angular-nona-compat')) throw Error('Move angular-nona-compat to the external toolchain')
    }
    for (const [key, pkg] of Object.entries(lock)) {
      if (pkg.name === 'angular-nona-compat' || /(^|\/)node_modules\/angular-nona-compat$/.test(key)) {
        throw Error('Unexpected compat dependency in input lock: ' + key)
      }
    }
    const tsconfig = join(output, 'tsconfig.json')
    write(tsconfig, {
      extends: './source/' + config,
      compilerOptions: {rootDir: './source', outDir: './aot', noEmit: false, noEmitOnError: true,
        sourceMap: false, declaration: false, incremental: false},
      angularCompilerOptions: {compilationMode: 'full'},
    })
    const parsed = ts.getParsedCommandLineOfConfigFile(tsconfig, {}, {
      ...ts.sys, readFile: configReader(ts,source,tsconfig,inside),
      onUnRecoverableConfigFileDiagnostic: d => { throw Error(String(d.messageText)) },
    })
    // TypeScript turns readFile failures in inherited configs into diagnostics
    // and can still return all root files. Never let ngc retry those reads.
    const error = parsed?.errors.find(d => d.category === ts.DiagnosticCategory.Error)
    if (error) throw Error(ts.flattenDiagnosticMessageText(error.messageText,'\n'))
    if (!parsed?.fileNames.includes(join(source, entry).split(sep).join('/'))) {
      throw Error('The selected TS configuration must include ' + entry)
    }
    if (parsed.fileNames.some(file => !inside(source, file))) throw Error('TS inputs outside workspace')
    const compiler = require.resolve('@angular/compiler-cli/package.json')
    const ngc = resolve(dirname(compiler), read(compiler).bin.ngc)
    execFileSync(process.execPath, [ngc, '-p', tsconfig], {cwd: output, stdio: 'inherit'})
    const emitted = entry.replace(/\.ts$/, '.js')
    if (!existsSync(join(aot, emitted))) throw Error('No AOT output for ' + entry)
    const graphInput = {require, tools, aot, source, emitted, options: parsed.options,
      ...packageChecks(tools,lock,read)}
    const graph = await inspectGraph(graphInput)
    report = {project: name, entry, config, versions, input: before.input, ngcExit: 0, ...graph,
      nativeLink: 'not attempted', runtime: 'not tested'}
    if (native) {
      const {buildNative} = await import('./native.mjs')
      result = await buildNative({graphInput, report, options, values, output, ngc})
    }
  } finally {
    try {
      if (before) {
        const after = snapshot(false)
        if (after.input.sha256 !== before.input.sha256 || after.unstaged !== before.unstaged) {
          throw Error('Application inputs changed')
        }
      }
      if (report) write(join(output, 'inspection.json'), report)
    } finally {
      rmSync(source, {recursive: true, force: true})
    }
  }
  if (result) write(join(output, 'native.json'), result)
  if (!native) console.log('AOT and JS analysis only:', report.entry, report.applicationModules, 'application modules,',
    report.partialLibraries.length, 'linked library files,', report.externalImports.length, 'external imports,',
    report.globals.length, 'global references')
}
