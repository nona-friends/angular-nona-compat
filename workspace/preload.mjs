import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join, posix} from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const identifier = /^[a-zA-Z_$][\w$]*$/
const record = obj => !!obj && typeof obj === 'object' && !Array.isArray(obj)
const fail = message => { throw Error('Preload plan: ' + message) }

// Follow one reviewed contextBridge exposure through local import bindings.
// Evaluate only a named build flag comparison. Never load application modules,
// execute a preload, read process.env or provide a global IPC object.
export function readPreload(babel, source, file) {
  const bytes = readFileSync(file)
  const spec = JSON.parse(bytes)
  if (!record(spec) || !record(spec.sources) || !record(spec.defines) ||
      !Array.isArray(spec.fields) || !spec.fields.length || typeof spec.entry !== 'string' ||
      Object.keys(spec).some(key => !['entry','sources','defines','fields'].includes(key))) {
    fail('expected entry, sources, defines and fields')
  }
  const t = babel.types
  const modules = new Map()
  const used = new Set()

  function load(name) {
    if (modules.has(name)) return modules.get(name)
    if (!/^(?:[\w.-]+\/)*[\w.-]+\.ts$/.test(name) || name.split('/').some(s => s === '..' || s === '.') ||
        !Object.hasOwn(spec.sources,name)) fail('unreviewed source ' + name)
    const data = readFileSync(join(source,name))
    if (sha(data) !== spec.sources[name]) fail('source hash mismatch for ' + name)
    const ast = babel.parseSync(data.toString('utf8'), {filename:name, configFile:false, babelrc:false,
      sourceType:'module', parserOpts:{plugins:['typescript']}})
    let scope
    babel.traverse(ast, {Program(path) { scope = path.scope; path.stop() }})
    const mod = {name, body:ast.program.body, scope}
    modules.set(name,mod)
    return mod
  }
  function imported(mod,node) {
    if (!t.isIdentifier(node)) fail('expected imported identifier in ' + mod.name)
    const binding = mod.scope.getBinding(node.name)
    const item = binding?.path.node
    const declaration = binding?.path.parent
    if (!binding?.constant || !t.isImportDeclaration(declaration) || declaration.importKind === 'type' ||
        item.importKind === 'type' || !(t.isImportSpecifier(item) || t.isImportDefaultSpecifier(item))) {
      fail('expected static value import ' + node.name + ' in ' + mod.name)
    }
    // const imports can still refer to mutable objects. A second reference
    // can pass the object to a writer before the exposure takes place.
    if (binding.referencePaths.some(ref => ref.node !== node &&
        !(mod.name === spec.entry && ref.parentPath.isExportSpecifier()))) {
      fail('additional use of ' + node.name + ' in ' + mod.name)
    }
    return {file:declaration.source.value, name:t.isImportDefaultSpecifier(item) ? 'default' : item.imported.name}
  }
  function follow(mod,node) {
    const target = imported(mod,node)
    if (!/^\.{1,2}\//.test(target.file) || !target.name) fail('expected a relative source import in ' + mod.name)
    const name = posix.join(posix.dirname(mod.name),target.file + '.ts')
    for (const decl of mod.body) {
      if (!t.isImportDeclaration(decl) || !/^\.{1,2}\//.test(decl.source.value)) continue
      const path = posix.join(posix.dirname(mod.name),decl.source.value.replace(/\.[jt]s$/,'') + '.ts')
      if (path !== name) continue
      if (decl.specifiers.some(s => s.local.name !== node.name &&
          (t.isImportNamespaceSpecifier(s) || (t.isImportDefaultSpecifier(s) ? 'default' : s.imported.name) === target.name))) {
        fail('additional use of imported export ' + target.name + ' in ' + mod.name)
      }
    }
    const next = load(name)
    for (const statement of next.body) {
      if (target.name === 'default' && t.isExportDefaultDeclaration(statement)) {
        if (!t.isObjectExpression(statement.declaration)) fail('expected default object in ' + name)
        return [next,statement.declaration]
      }
      if (!t.isExportNamedDeclaration(statement)) continue
      const decl = statement.declaration
      const binding = next.scope.getBinding(target.name)
      if (!binding?.constant) continue
      if (t.isFunctionDeclaration(decl) && decl.id?.name === target.name) return [next,decl]
      if (t.isVariableDeclaration(decl,{kind:'const'})) {
        const value = decl.declarations.find(d => t.isIdentifier(d.id,{name:target.name}))
        if (value) {
          if (binding.referencePaths.some(ref => ref.node !== statement) ||
              decl.declarations.length !== 1 ||
              next.body.some(other => other !== statement && !t.isImportDeclaration(other))) {
            fail('additional use of ' + target.name + ' in ' + name)
          }
          if (!t.isObjectExpression(value.init) || value.init.properties.some(prop =>
              !t.isObjectProperty(prop) || prop.computed || !t.isIdentifier(prop.value))) {
            fail('expected a static object of bindings in ' + name)
          }
          return [next,value.init]
        }
      }
    }
    fail('expected immutable export ' + target.name + ' from ' + name)
  }
  function member(mod,obj,name) {
    if (!t.isObjectExpression(obj) || obj.properties.some(p => p.computed ||
        !(t.isObjectProperty(p) || t.isObjectMethod(p)))) fail('expected a static object in ' + mod.name)
    const matches = obj.properties.filter(p => (p.key.name ?? p.key.value) === name)
    if (matches.length !== 1 || !t.isObjectProperty(matches[0])) fail('ambiguous or missing field ' + name)
    return matches[0].value
  }
  function comparison(mod,node) {
    if (!t.isCallExpression(node) || node.arguments.length) fail('expected a zero-argument flag call in ' + mod.name)
    const [owner,fn] = follow(mod,node.callee)
    if (!t.isFunctionDeclaration(fn) || fn.async || fn.generator || fn.params.length ||
        fn.body.body.length !== 1 || !t.isReturnStatement(fn.body.body[0])) {
      fail('expected a single flag return in ' + owner.name)
    }
    const expr = fn.body.body[0].argument
    if (!t.isBinaryExpression(expr) || !['===','!=='].includes(expr.operator) ||
        !t.isIdentifier(expr.left) || !t.isStringLiteral(expr.right)) {
      fail('expected a build string comparison in ' + owner.name)
    }
    const key = expr.left.name
    const local = owner.scope.getBinding(key)
    if ((local && !local.path.parent?.declare) || fn.id.name === key || key === 'arguments' ||
        !Object.hasOwn(spec.defines,key) || typeof spec.defines[key] !== 'string') {
      fail('expected an explicit unbound build string for ' + key)
    }
    used.add(key)
    const equal = spec.defines[key] === expr.right.value
    return {module:owner.name, line:fn.loc.start.line, name:fn.id.name, define:key,
      value:expr.operator === '===' ? equal : !equal}
  }

  const entry = load(spec.entry)
  const statements = entry.body.filter(s => !t.isImportDeclaration(s) &&
    !(t.isExportNamedDeclaration(s) && !s.declaration && !s.source))
  const call = statements[0]?.expression
  if (statements.length !== 1 || !t.isCallExpression(call) || !t.isMemberExpression(call.callee) ||
      call.callee.computed || !t.isIdentifier(call.callee.property,{name:'exposeInMainWorld'}) ||
      call.arguments.length !== 2 || !t.isStringLiteral(call.arguments[0])) {
    fail('expected one direct contextBridge exposure in ' + entry.name)
  }
  const bridge = imported(entry,call.callee.object)
  if (bridge.file !== 'electron' || bridge.name !== 'contextBridge') fail('unexpected contextBridge import')
  const root = call.arguments[0].value
  if (!identifier.test(root) || ['window','document','globalThis','process','global','self'].includes(root) ||
      /^(?:clear|set)(?:Timeout|Interval)$/.test(root)) fail('unsupported exposed name ' + root)
  const fields = Object.create(null)
  for (const field of spec.fields) {
    if (typeof field !== 'string' || Object.hasOwn(fields,field)) fail('expected unique field names')
    const parts = field.split('.')
    if (parts.shift() !== root || !parts.length ||
        !parts.every(part => part !== '__proto__' && identifier.test(part))) fail('bad field ' + field)
    let [mod,value] = follow(entry,call.arguments[1])
    for (const part of parts) {
      if (t.isIdentifier(value)) [mod,value] = follow(mod,value)
      value = member(mod,value,part)
    }
    fields[field] = comparison(mod,value)
  }
  if (used.size !== Object.keys(spec.defines).length || modules.size !== Object.keys(spec.sources).length) {
    fail('unused defines or sources')
  }
  return {planSha256:sha(bytes), root, fields, sources:spec.sources}
}
