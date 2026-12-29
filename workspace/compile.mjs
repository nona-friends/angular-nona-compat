import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {parseArgs} from 'node:util'
import {inspectGraph} from '../aot-graph.mjs'
import {NativeRequirementsError} from './requirements.mjs'

export function nativeOptions(build) {
  const selected = build?.defaultConfiguration
  const config = selected ? build.configurations?.[selected] : {}
  if (!config) throw Error('angular.json: missing default configuration ' + selected)
  const options = {...build?.options, ...config}
  for (const key of ['fileReplacements', 'define', 'externalDependencies', 'loader']) {
    if (Object.keys(options[key] ?? {}).length) {
      throw Error('angular.json: unsupported ' + key + ' in ' + (selected ?? 'build.options'))
    }
  }
  return options
}

export async function runWorkspace(native) {
  const {positionals, values} = parseArgs({allowPositionals: true, options: {
    project: {type: 'string'}, tsconfig: {type: 'string'}, entry: {type: 'string'},
    'preload-plan': {type:'string'},
    'style-plan': {type:'string'}, ...(!native ? {styles:{type:'boolean'}} : {}),
    ...(native ? {elf: {type: 'boolean'}, 'source-locations': {type:'boolean'},
      'gtk-reject-drops': {type:'boolean'},
      'skip-script': {type: 'string', multiple: true}} : {}),
  }})
  const [workspace, destination] = positionals
  if (positionals.length !== 2 || !/^[a-zA-Z0-9][\w.-]*$/.test(destination)) {
    throw Error('Usage: ' + (native ? 'angular-nona' : 'angular-nona-inspect') +
      ' <workspace> <new-folder-name> [--project name | --entry file] [--tsconfig file] [--style-plan path] [--preload-plan path]' +
      (native ? ' [--elf] [--source-locations] [--gtk-reject-drops] [--skip-script path]' : ' [--styles]'))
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
    let count = 0
    function visit(dir) {
      if (copy) mkdirSync(join(source, dir))
      for (const item of readdirSync(join(app, dir), {withFileTypes: true})
        .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        if (['node_modules', '.angular', '.git', 'dist'].includes(item.name)) continue
        const path = dir + item.name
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
    return {count, sha256: digest.digest('hex')}
  }

  mkdirSync(output)
  let before, report, result, styles, refusal
  try {
    before = snapshot(true)
    const root = read(join(source, 'package.json'))
    const angular = join(source, 'angular.json')
    let name, build
    if (values.entry !== undefined) {
      if (existsSync(angular) || values.project !== undefined) {
        throw Error('--entry is only for projects without angular.json or --project')
      }
      name = root.name || 'application'
      build = {options: {browser: values.entry, tsConfig: 'tsconfig.json'}}
    } else {
      if (!existsSync(angular)) throw Error('Missing angular.json. Supply the original TypeScript entry with --entry')
      const projects = Object.entries(read(angular).projects)
        .filter(([key, p]) => p.projectType === 'application' && (!values.project || values.project === key))
      if (projects.length !== 1) throw Error('Select one Angular application with --project')
      const project = projects[0][1]
      name = projects[0][0]
      build = (project.architect ?? project.targets)?.build
    }
    const processStyles = native || values.styles || values['style-plan']
    const options = processStyles ? nativeOptions(build) : build?.options ?? {}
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
    if (native) {
      for (const dep of ['@angular/common', '@angular/platform-browser']) {
        const actual = require(dep + '/package.json').version
        const pinned = lock['node_modules/' + dep]
        if (pinned && pinned.version !== actual) throw Error(dep + ': expected ' + pinned.version + ', installed ' + actual)
        versions[dep] = actual
      }
    }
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
        sourceMap: !!values['source-locations'], declaration: false, incremental: false,
        ...(values['source-locations'] ? {inlineSourceMap:false, inlineSources:false, sourceRoot:'', mapRoot:''} : {})},
      angularCompilerOptions: {compilationMode: 'full'},
    })
    const parsed = ts.getParsedCommandLineOfConfigFile(tsconfig, {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw Error(String(d.messageText)) },
    })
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
      gtkRejectDrops: !!values['gtk-reject-drops']}
    if (values['preload-plan'] !== undefined) {
      const file = realpathSync(values['preload-plan'])
      if (inside(app,file) || inside(output,file)) throw Error('Keep the preload plan in the external toolchain')
      const {readPreload} = await import('./preload.mjs')
      graphInput.preload = readPreload(require('@babel/core'),source,file,{ts,options:parsed.options})
    }
    const graph = await inspectGraph(graphInput)
    report = {project: name, entry, config, versions, input: before, ngcExit: 0, ...graph,
      preload: graphInput.preload,
      nativeLink: 'not attempted', elfBuild: values.elf ? 'not attempted' : 'not requested',
      runtime: 'not tested'}
    if (processStyles) {
      const {prepareStyles} = await import('./styles.mjs')
      const planFile = values['style-plan'] && realpathSync(values['style-plan'])
      if (planFile && inside(app,planFile)) throw Error('Keep the style plan in the external toolchain')
      styles = await prepareStyles({graphInput, options, output, planFile, report})
      console.log('Processed global styles:', styles.summary.entries.length, 'from',
        Object.keys(styles.summary.sources).length, 'files')
      for (const warning of styles.summary.warnings) console.warn(warning)
    }
    if (native) {
      const {buildNative} = await import('./native.mjs')
      result = await buildNative({graphInput, report, options, values, output, ngc, prepared:styles})
    }
  } catch (error) {
    if (report?.nativeLink === 'linking') report.nativeLink = 'failed'
    if (report?.elfBuild === 'building') report.elfBuild = 'failed'
    if (!(error instanceof NativeRequirementsError)) throw error
    report.nativeLink = 'blocked'
    refusal = error
  } finally {
    try {
      if (before && snapshot(false).sha256 !== before.sha256) throw Error('Application inputs changed')
      if (report) write(join(output, 'inspection.json'), report)
      if (styles) {
        if (!native || refusal) {
          mkdirSync(join(output,'styles'))
          styles.sheets.forEach(({css},i) => writeFileSync(join(output,'styles',i + '.css'),css,{flag:'wx'}))
        }
        write(join(output,'styles.json'),styles.summary)
      }
    } finally {
      rmSync(source, {recursive: true, force: true})
    }
  }
  if (refusal) {
    write(join(output,'requirements.json'),refusal.requirements)
    throw refusal
  }
  if (result) write(join(output, 'native.json'), result)
  if (!native) console.log('Build-time analysis only:', report.entry, report.applicationModules, 'application modules,',
    report.partialLibraries.length, 'linked library files,', report.externalImports.length, 'external imports,',
    report.globals.length, 'global references')
}
