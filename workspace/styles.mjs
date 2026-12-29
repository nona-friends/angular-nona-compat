import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const hash = data => createHash('sha256').update(data).digest('hex')
const slash = path => path.split(sep).join('/')
const style = /\.(css|scss|sass)$/i
const json = file => JSON.parse(readFileSync(file, 'utf8'))
function inside(base, file) {
  const name = relative(base, file)
  return name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name)
}
function local(base, name) {
  if (!name || isAbsolute(name) || !inside(base, resolve(base, name))) {
    throw Error('Expected local style input: ' + name)
  }
  return resolve(base, name)
}

// Extract only unconditional, top-level side effects. Requiring a value,
// loading a sheet in a branch or using a shadowed require is not equivalent.
export function entryStyles(babel, code, emitted) {
  const imports = []
  const ast = babel.parseSync(code, {babelrc:false, configFile:false, sourceType:'unambiguous'})
  babel.traverse(ast, {Program(path) {
    for (const stmt of path.node.body) {
      let specifier
      if (stmt.type === 'ImportDeclaration' && !stmt.specifiers.length) {
        specifier = stmt.source.value
      } else if (stmt.type === 'ExpressionStatement' && !path.scope.getBinding('require')) {
        const call = stmt.expression
        if (call.type === 'CallExpression' && call.callee.type === 'Identifier' &&
            call.callee.name === 'require' && call.arguments.length === 1 &&
            call.arguments[0].type === 'StringLiteral') specifier = call.arguments[0].value
      }
      if (!specifier || !style.test(specifier)) continue
      if (!/^\.{1,2}\//.test(specifier)) throw Error(emitted + ':' + stmt.loc.start.line +
        ': expected a relative stylesheet path, got ' + specifier)
      imports.push({specifier, line:stmt.loc.start.line, start:stmt.start, end:stmt.end, static:stmt.type === 'ImportDeclaration'})
    }
    path.stop()
  }})
  // Keep all locations in the emitted file stable for JS diagnostics. No
  // changes are written to the original file or ngc output.
  let linked = code
  for (const {start, end} of imports.slice().reverse()) {
    linked = linked.slice(0,start) + linked.slice(start,end).replace(/[^\r\n]/g,' ') + linked.slice(end)
  }
  imports.sort((a,b) => Number(b.static) - Number(a.static))
  return {linked, imports:imports.map(({specifier,line}) => ({module:emitted, line, specifier}))}
}

// Only a caller-supplied plan can enable executable configuration. Verify
// every selected file before requiring either entry. Trusted build inputs
// are still required: this is integrity checking, not a JavaScript sandbox.
function configure(plan, source, scratch, record, tool, modules) {
  const {postcss, tailwind, configs} = plan
  if (!configs || !Object.hasOwn(configs,postcss) || !Object.hasOwn(configs,tailwind)) {
    throw Error('PostCSS and Tailwind configuration must both be pinned')
  }
  writeFileSync(join(scratch,'package.json'),'{"type":"commonjs"}',{flag:'wx'})
  for (const [name, expected] of Object.entries(configs)) {
    if (!/\.(?:c?js|json)$/.test(name)) throw Error('Unsupported style configuration: ' + name)
    const bytes = record(local(source,name))
    if (hash(bytes) !== expected) throw Error('Style configuration hash mismatch: ' + name)
    const file = local(scratch,name)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,bytes,{flag:'wx'})
  }
  const load = createRequire(join(scratch,'package.json'))
  const importer = tool('postcss-import')
  const utility = tool('tailwindcss')
  const plugins = load(local(scratch,postcss)).plugins
  const config = load(local(scratch,tailwind))
  if (!Array.isArray(plugins) || !plugins.includes(utility) || !Array.isArray(config.content)) {
    throw Error('Expected a PostCSS plugin array with Tailwind and an array of content globs')
  }
  const content = config.content.map(glob => {
    if (typeof glob !== 'string' || glob.startsWith('!')) throw Error('Unsupported Tailwind content pattern')
    const name = isAbsolute(glob) ? relative(scratch,glob) : glob
    return slash(local(source,name))
  })
  const configured = plugins.map(plugin => {
    if (plugin === utility) return utility({...config,content})
    if (plugin === importer) return importer({path:[modules],load:file=>record(file).toString('utf8')})
    return plugin.postcss === true ? plugin() : plugin
  })
  return {configured, content:content.map(file => slash(relative(source,file)))}
}

export async function prepareStyles({graphInput, options, output, planFile, report}) {
  const {source, tools, require, aot, emitted} = graphInput
  const modules = join(tools,'node_modules')
  const sources = Object.create(null)
  const versions = {}
  const warnings = new Set()
  const entries = []
  const sheets = []
  const includePaths = (options.stylePreprocessorOptions?.includePaths ?? []).map(name => {
    if (name === 'node_modules') return modules
    if (name.startsWith('node_modules/')) return local(modules,name.slice(13))
    return local(source,name)
  })
  function record(file) {
    const resolved = realpathSync(file)
    const name = inside(source,resolved) ? relative(source,resolved) :
      inside(modules,resolved) ? 'node_modules/' + relative(modules,resolved) : null
    if (!name) throw Error('Stylesheet outside the workspace and tool dependencies')
    const bytes = readFileSync(resolved)
    if (style.test(name) && /@config\b/i.test(bytes.toString('utf8'))) {
      throw Error('Use the external style plan instead of a CSS @config directive: ' + name)
    }
    sources[slash(name)] = hash(bytes)
    return bytes
  }
  let lock
  function checkVersion(name) {
    if (typeof name !== 'string' || !/^(?:@[a-z0-9_-]+\/)?[a-z0-9_-][a-z0-9_.-]*$/i.test(name)) {
      throw Error('Expected an npm package name in style dependencies')
    }
    lock ??= json(join(source,'package-lock.json')).packages
    const pinned = lock['node_modules/' + name]?.version
    if (!pinned) throw Error('Missing locked style tool: ' + name)
    const actual = json(join(modules,name,'package.json')).version
    if (pinned !== actual) throw Error(name + ': expected ' + pinned + ', installed ' + actual)
    versions[name] = actual
  }
  function tool(name) {
    checkVersion(name)
    return require(name)
  }

  const external = report.externalImports.filter(d => d.kind === 'stylesheet')
  const entry = external.some(d => d.module === emitted)
    ? entryStyles(require('@babel/core'),readFileSync(join(aot,emitted),'utf8'),emitted)
    : {imports:[]}
  const handled = new Set(entry.imports.map(i => i.specifier))
  for (const dep of external) {
    if (dep.module !== emitted || !handled.has(dep.specifier)) {
      throw Error(dep.module + ': unsupported stylesheet use ' + dep.specifier +
        '. Expected a side-effect import or require in the entry module')
    }
  }
  const files = (options.styles ?? []).map(item => {
    const name = typeof item === 'string' ? item : item.input
    if (item.inject === false || !style.test(name)) throw Error('Expected a global stylesheet: ' + name)
    return name
  })
  const imported = new Set()
  for (const dep of entry.imports) {
    const path = join(dirname(emitted),dep.specifier)
    dep.name = slash(relative(source,local(source,path)))
    if (!imported.has(dep.name)) files.push(dep.name)
    imported.add(dep.name)
  }

  const scratch = planFile ? mkdtempSync(join(output,'style-config-')) : undefined
  try {
    const planBytes = planFile && readFileSync(planFile)
    const plan = planBytes && JSON.parse(planBytes)
    if (planFile && (!plan || typeof plan !== 'object' || !Array.isArray(plan.dependencies ?? []))) {
      throw Error('Expected a style plan with an optional dependencies array')
    }
    for (const name of plan?.dependencies ?? []) checkVersion(name)
    const setup = plan && configure(plan,source,scratch,record,tool,modules)
    for (const name of files) {
      const pipeline = []
      const file = name.startsWith('node_modules/') ? local(modules,name.slice(13)) : local(source,name)
      let css = record(file).toString('utf8')
      if (/\.s[ac]ss$/i.test(file)) {
        const sass = tool('sass')
        pipeline.push('sass')
        const result = sass.compile(file,{loadPaths:[...includePaths,modules],charset:false,logger:{
          warn(message,info) { warnings.add(info.deprecationType ? 'Sass deprecation: ' + info.deprecationType.id : message) },
        }})
        for (const url of result.loadedUrls) if (url.protocol === 'file:') record(fileURLToPath(url))
        css = result.css
      }
      const plugins = setup && /\.css$/i.test(file) ? setup.configured : []
      const directives = css.replace(/\/\*[^]*?\*\//g,'')
      const imports = /@import\b/i.test(directives)
      if (!plugins.length && /@(?:apply|tailwind|config)\b/i.test(directives)) {
        throw Error('Unresolved Tailwind directive in ' + name + '. Expected a configured CSS pipeline')
      }
      if (plugins.length || imports) {
        const postcss = tool('postcss')
        const steps = plugins.length ? plugins : [tool('postcss-import')({
          path:[modules], load:path=>record(path).toString('utf8'),
        })]
        const result = await postcss(steps).process(css,{from:file,map:false})
        result.root.walkAtRules(/^(?:import|tailwind|apply|config)$/i, rule => {
          throw rule.error('Unresolved @' + rule.name + ' in ' + name)
        })
        for (const warning of result.warnings()) warnings.add(warning.text)
        for (const plugin of steps) pipeline.push(plugin.postcssPlugin ?? 'custom')
        css = result.css
      }
      sheets.push({name,css})
      entries.push({name,sha256:hash(css),bytes:Buffer.byteLength(css),pipeline})
    }
    const summary = {entries,sources,versions,warnings:[...warnings],imports:entry.imports,
      content:setup?.content,planSha256:planBytes ? hash(planBytes) : undefined}
    return {sheets,summary,linked:entry.linked}
  } finally {
    if (scratch) rmSync(scratch,{recursive:true,force:true})
  }
}
