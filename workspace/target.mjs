import {join, relative, sep} from 'node:path'

// Imports are live bindings. Some Babel versions mark them non-constant
// even without a local write. Validate writes here and the export at source.
export function unwrittenImport(binding) {
  return binding?.kind === 'module' && binding.constantViolations.length === 0
}

export function sourceName(compiler, source, mod, specifier) {
  const {ts,options} = compiler
  const found = ts.resolveModuleName(specifier,join(source,mod.name),options,ts.sys).resolvedModule
  if (found && !found.isExternalLibraryImport) return relative(source,found.resolvedFileName).split(sep).join('/')
}

// The reviewed source is data. Do not import application modules, evaluate
// JavaScript or read the host's process object to decide the target platform.
export function targetValue({t, source, owner, fn, compiler, load, target, enumSources, selectors, launch, launchLists}) {
  const fail = reason => { throw Error('Preload plan: ' + owner.name + ' ' + fn.id.name + ': ' + reason) }
  if (target !== 'linux-x64') fail('expected target linux-x64')
  const os = 'linux'
  const details = {module:owner.name, line:fn.loc.start.line, name:fn.id.name, target}

  function scopeFor(decl) {
    const binding = owner.scope.getBinding(decl.id.name)
    if (!binding?.constant || binding.path.node !== decl || decl.async || decl.generator || decl.params.length ||
        binding.path.scope.getBinding('process')) fail('expected an immutable unshadowed platform function')
    return binding.path.scope
  }
  const processField = (expr, name) => t.isMemberExpression(expr) && !expr.computed &&
    t.isIdentifier(expr.object,{name:'process'}) && t.isIdentifier(expr.property,{name})
  const visiting = new Set()
  function predicate(decl) {
    if (visiting.has(decl)) fail('recursive platform guard')
    visiting.add(decl)
    const scope = scopeFor(decl)
    const known = new Map()
    const opaque = new Set()
    function flag(expr) {
      if (t.isIdentifier(expr) && known.has(expr.name)) return known.get(expr.name)
      if (t.isBinaryExpression(expr) && ['===','!=='].includes(expr.operator) &&
          processField(expr.left,'platform') && t.isStringLiteral(expr.right)) {
        return expr.operator === '===' ? os === expr.right.value : os !== expr.right.value
      }
      if (t.isCallExpression(expr) && t.isIdentifier(expr.callee) && !expr.arguments.length) {
        const helper = scope.getBinding(expr.callee.name)
        if (helper?.scope === owner.scope && helper.path.isFunctionDeclaration()) return predicate(helper.path.node)
      }
      if (t.isLogicalExpression(expr)) {
        // Short circuit before inspecting an unreachable packaging detail.
        if (expr.operator === '&&') return flag(expr.left) && flag(expr.right)
        if (expr.operator === '||') return flag(expr.left) || flag(expr.right)
      }
      fail('platform flag depends on an unsupported or unknown value')
    }
    const body = decl.body.body
    for (const statement of body.slice(0,-1)) {
      if (t.isVariableDeclaration(statement) && statement.declarations.length === 1) {
        const item = statement.declarations[0]
        if (!t.isIdentifier(item.id)) fail('expected a local name')
        const name = item.id.name
        if (statement.kind === 'const') known.set(name,flag(item.init))
        // The Electron store indicator is opaque. Never assign a fabricated
        // value to it. The result must be independent of its value.
        else if (statement.kind === 'let' && processField(item.init,'windowsStore')) opaque.add(name)
        else fail('unknown platform initializer')
        continue
      }
      if (t.isIfStatement(statement) && !statement.alternate && !flag(statement.test) &&
          t.isBlockStatement(statement.consequent) && statement.consequent.body.length === 1) {
        const assignment = statement.consequent.body[0].expression
        if (t.isAssignmentExpression(assignment,{operator:'='}) && t.isIdentifier(assignment.left) &&
            opaque.has(assignment.left.name) && t.isBooleanLiteral(assignment.right)) continue
      }
      fail('unsupported platform statement')
    }
    const last = body.at(-1)
    if (!t.isReturnStatement(last)) fail('expected platform return')
    const result = flag(last.argument)
    visiting.delete(decl)
    return result
  }

  // A reviewed Linux predicate can sample a small set of public packaging
  // signals at native startup. Keep raw environment values out of reports.
  function launchChecks() {
    const scope = scopeFor(fn)
    const parts = []
    function flatten(expr) {
      if (t.isLogicalExpression(expr,{operator:'&&'})) {
        flatten(expr.left)
        flatten(expr.right)
      } else parts.push(expr)
    }
    if (fn.body.body.length !== 1 || !t.isReturnStatement(fn.body.body[0])) fail('expected a packaging return')
    flatten(fn.body.body[0].argument)
    const guard = parts.shift()
    const helper = t.isCallExpression(guard) && t.isIdentifier(guard.callee) && guard.arguments.length === 0 &&
      scope.getBinding(guard.callee.name)
    if (helper) {
      if (helper.scope !== owner.scope || !helper.path.isFunctionDeclaration() || !predicate(helper.path.node)) {
        fail('expected an active platform guard')
      }
    } else if (!t.isBinaryExpression(guard,{operator:'==='}) || !processField(guard.left,'platform') ||
        !t.isStringLiteral(guard.right,{value:os})) {
      fail('expected a Linux guard')
    }
    const pending = new Set(launch)
    function checked(key) {
      if (!pending.delete(key)) fail('unexpected or repeated packaging variable ' + key)
      return key
    }
    function variable(node) {
      if (!t.isMemberExpression(node) || node.computed || !processField(node.object,'env') ||
          !t.isIdentifier(node.property)) fail('expected direct packaging variable')
      return checked(node.property.name)
    }
    const checks = parts.map(node => {
      if (t.isBinaryExpression(node,{operator:'in'}) && t.isStringLiteral(node.left) && processField(node.right,'env')) {
        return {key:checked(node.left.value),test:'present'}
      }
      if (t.isBinaryExpression(node,{operator:'!='}) && t.isNullLiteral(node.right)) {
        return {key:variable(node.left),test:'defined'}
      }
      if (t.isCallExpression(node) && t.isMemberExpression(node.callee) && !node.callee.computed &&
          t.isIdentifier(node.callee.property,{name:'includes'}) && t.isIdentifier(node.callee.object) &&
          node.arguments.length === 1 && t.isLogicalExpression(node.arguments[0],{operator:'??'}) &&
          t.isStringLiteral(node.arguments[0].right,{value:''})) {
        const ref = node.callee.object
        const list = scope.getBinding(ref.name)
        if (!list?.constant || list.kind !== 'const' || list.scope !== owner.scope ||
            !list.path.isVariableDeclarator() || list.path.node.start >= fn.start ||
            !t.isIdentifier(list.path.node.id) || !t.isArrayExpression(list.path.node.init) ||
            list.referencePaths.some(path => path.node !== ref && !path.isExportNamedDeclaration())) {
          fail('expected a single-use constant packaging list')
        }
        if (!launchLists.has(owner.name)) launchLists.set(owner.name,new Set())
        launchLists.get(owner.name).add(ref.name)
        const items = list.path.node.init.elements
        if (!items.length || items.some(item => !t.isStringLiteral(item))) fail('expected literal packaging names')
        return {key:variable(node.arguments[0].left),test:'includes',items:items.map(item=>item.value)}
      }
      fail('unsupported launch predicate')
    })
    if (pending.size) fail('unused packaging variables')
    return checks
  }

  if (launch) return {...details,kind:'launch',checks:launchChecks()}

  // Use the actual tsconfig for aliases. Only the reviewed sources can
  // supply enum values. Re-exports are searched for ambiguity, not stopped
  // at the first module that offers a plausible name.
  function resolveImport(mod,specifier) {
    const name = sourceName(compiler,source,mod,specifier)
    if (!name) fail('expected a local TypeScript enum import')
    enumSources.add(name)
    return load(name)
  }
  function staticSibling(decl) {
    if (t.isTSTypeAliasDeclaration(decl) || t.isTSInterfaceDeclaration(decl)) return true
    if (t.isTSEnumDeclaration(decl)) {
      const prior = new Set()
      for (const item of decl.body?.members ?? decl.members) {
        const init = item.initializer
        if (!t.isIdentifier(item.id) || (init && !t.isNumericLiteral(init) && !t.isStringLiteral(init) &&
            !(t.isIdentifier(init) && prior.has(init.name)))) return false
        prior.add(item.id.name)
      }
      return true
    }
    if (!t.isVariableDeclaration(decl,{kind:'const'})) return false
    return decl.declarations.every(({id,init}) => {
      if (!t.isIdentifier(id) || !t.isCallExpression(init) || init.arguments.length !== 1 ||
          !t.isMemberExpression(init.callee) || init.callee.computed ||
          !t.isIdentifier(init.callee.object,{name:'Object'}) || !t.isIdentifier(init.callee.property,{name:'freeze'})) return false
      const arg = init.arguments[0]
      const table = t.isTSAsExpression(arg) ? arg.expression : arg
      return t.isObjectExpression(table) && table.properties.every(p => t.isObjectProperty(p) &&
        !p.computed && (t.isStringLiteral(p.value) || t.isNumericLiteral(p.value)))
    })
  }
  function enumValue(mod, exported, member, stack = new Set()) {
    if (stack.has(mod)) fail('cyclic enum exports')
    stack.add(mod)
    const choices = []
    if (mod.body.some(s => t.isExportAllDeclaration(s)) && !mod.body.every(s => t.isExportAllDeclaration(s))) {
      fail('expected a static star re-export module')
    }
    for (const item of mod.body) {
      if (t.isExportAllDeclaration(item) && item.exportKind !== 'type') {
        choices.push(...enumValue(resolveImport(mod,item.source.value),exported,member,stack))
        continue
      }
      if (!t.isExportNamedDeclaration(item)) {
        if (t.isTSInterfaceDeclaration(item) || t.isTSTypeAliasDeclaration(item)) continue
        fail('unexpected statement in enum module')
      }
      if (item.specifiers.some(s => (s.exported?.name ?? s.exported?.value) === exported)) {
        fail('expected an explicit enum declaration or star re-export')
      }
      const decl = item.declaration
      if (t.isVariableDeclaration(decl) && decl.declarations.some(d =>
          !t.isIdentifier(d.id) || d.id.name === exported)) fail('ambiguous enum export')
      if (decl?.id?.name !== exported) {
        if (item.source && item.specifiers.length && item.specifiers.every(s=>t.isExportSpecifier(s))) {
          const sibling = resolveImport(mod,item.source.value)
          if (!sibling.body.every(s=>t.isExportNamedDeclaration(s) && staticSibling(s.declaration))) {
            fail('expected a static named re-export')
          }
          continue
        }
        if (!mod.body.some(s => t.isTSEnumDeclaration(s.declaration) && s.declaration.id.name === exported) &&
            !staticSibling(decl)) fail('unexpected runtime use in enum re-export')
        continue
      }
      if (!t.isTSEnumDeclaration(decl) || decl.declare) fail('expected a runtime enum')
      const values = new Map()
      for (const entry of decl.body?.members ?? decl.members) {
        if (!t.isIdentifier(entry.id) || values.has(entry.id.name) ||
            !t.isNumericLiteral(entry.initializer) || !Number.isSafeInteger(entry.initializer.value)) {
          fail('expected unique enum members with explicit integer values')
        }
        values.set(entry.id.name,entry.initializer.value)
      }
      if (!values.has(member)) fail('missing enum member ' + member)
      // Permit an enum and its static metadata table, never writes to
      // the enum or an escape of its object to a function.
      for (const statement of mod.body) {
        const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement
        if (declaration === decl || t.isTSInterfaceDeclaration(declaration) || t.isTSTypeAliasDeclaration(declaration)) continue
        if (t.isVariableDeclaration(declaration,{kind:'const'}) && declaration.declarations.every(d =>
          t.isIdentifier(d.id) && t.isObjectExpression(d.init) && d.init.properties.every(p =>
            t.isObjectProperty(p) && p.computed && t.isMemberExpression(p.key) && !p.key.computed &&
            t.isIdentifier(p.key.object,{name:exported}) && values.has(p.key.property.name) &&
            t.isObjectExpression(p.value) && p.value.properties.every(v =>
              t.isObjectProperty(v) && !v.computed && t.isStringLiteral(v.value))))) continue
        fail('unexpected runtime use in enum source')
      }
      choices.push({enumModule:mod.name, enum:exported, member, value:values.get(member)})
    }
    stack.delete(mod)
    return choices
  }

  function choose(statement) {
    const scope = scopeFor(fn)
    if (!processField(statement.discriminant,'platform')) fail('expected a platform switch')
    const cases = new Map()
    const refs = new Set()
    let binding
    for (const branch of statement.cases) {
      if (branch.test && !t.isStringLiteral(branch.test)) fail('non-literal platform case')
      const key = branch.test?.value
      const [ret] = branch.consequent
      if (cases.has(key) || branch.consequent.length !== 1 || !t.isReturnStatement(ret) ||
          !t.isMemberExpression(ret.argument) || ret.argument.computed || !t.isIdentifier(ret.argument.object)) {
        fail('expected a single enum return per platform')
      }
      const ref = ret.argument.object
      const current = scope.getBinding(ref.name)
      if (!unwrittenImport(current) || !current.path.isImportSpecifier() || current.path.node.importKind === 'type' ||
          current.path.parent.importKind === 'type' || (binding && current !== binding)) fail('expected one imported enum')
      binding = current
      refs.add(ref)
      cases.set(key,ret.argument.property.name)
    }
    const member = cases.get(os) ?? cases.get(undefined)
    if (!member || binding.referencePaths.some(ref => !refs.has(ref.node))) fail('ambiguous enum or missing target case')
    const mod = resolveImport(owner,binding.path.parent.source.value)
    const choices = enumValue(mod,binding.path.node.imported.name,member)
    if (choices.length !== 1) fail('expected one reviewed enum declaration')
    if (binding.path.parent.specifiers.length !== 1) fail('additional enum binding')
    selectors.add(binding.path.parent)
    return choices[0]
  }
  const body = fn.body.body
  return body.length === 1 && t.isSwitchStatement(body[0]) ?
    {...details,...choose(body[0])} : {...details,value:predicate(fn)}
}

// Emit only the verified boolean checks actually used in application code.
// Import this module before application initialization, as for a preload.
export function launchModule(preload, sites) {
  const flags = []
  for (const key of new Set(sites.map(site=>site.key))) {
    const field = preload.fields[key]
    if (field.kind !== 'launch') continue
    const expression = field.checks.map(check => {
      const name = JSON.stringify(check.key)
      const access = 'process.env[' + name + ']'
      if (check.test === 'present') return '(' + name + ' in process.env)'
      if (check.test === 'defined') return '(' + access + ' != null)'
      if (check.test === 'includes') return JSON.stringify(check.items) + '.includes(' + access + ' ?? "")'
      throw Error('Unexpected launch predicate')
    }).join(' && ')
    flags.push(JSON.stringify(key) + ': ' + expression)
  }
  return flags.length ? 'export const launchFlags = {' + flags.join(',\n') + '};\n' : ''
}
