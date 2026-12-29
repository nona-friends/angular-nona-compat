import {existsSync, readFileSync} from 'node:fs'
import {isBuiltin} from 'node:module'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseMediaQuery} from './workspace/media-query.mjs'
import {unwrittenImport} from './workspace/target.mjs'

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

// These are exact built-in module names in the pinned Nona compiler.
// A literal call lets the compiler include the required modules in the ELF.
// In particular, "buffer/" is an npm package and must use normal resolution.
const nativeModules = new Set(['buffer', 'events', 'path', 'stream', 'url', 'util'])
export function builtinBinding(specifier, syntax) {
  if (syntax !== 'import-statement' && syntax !== 'require-call') return
  const name = specifier.replace(/^node:/, '')
  if (nativeModules.has(name)) return 'node:' + name
}

// Resolve against the staged sources, then use *only* their AOT output.
// A missing file (e.g. a require() outside the TS program) is an error,
// never permission to silently substitute a similarly named built-in.
export function projectBuiltin(ts, specifier, importer, options, source, aot) {
  const original = join(source,relative(aot,importer))
  const local = ts.resolveModuleName(specifier, original, options, ts.sys).resolvedModule?.resolvedFileName
  if (!local || !within(source,local)) return
  const emitted = join(aot,relative(source,local)).replace(/\.([cm]?)tsx?$/, '.$1js')
  if (/\.d\.[cm]?ts$/.test(local) || !/\.[cm]?js$/.test(emitted) || !existsSync(emitted)) {
    throw Error(slash(relative(aot,importer)) + ': missing AOT module for ' + specifier +
      ' mapped to ' + slash(relative(source,local)))
  }
  return emitted
}

// esbuild cannot report non-literal loaders as external module edges. In
// the final IIFE even a surviving require shim would need a host loader.
export function checkLoaders(babel, code, module, bundled = false) {
  if (!/\brequire\b|\bimport\s*[(\/]|getBuiltinModule|\\u/.test(code)) return
  const ast = babel.parseSync(code,{configFile:false,babelrc:false,sourceType:'unambiguous',
    parserOpts:{allowReturnOutsideFunction:true}})
  const t = babel.types
  function reject(node, name) {
    throw Error(module + ':' + node.loc.start.line + ':' + (node.loc.start.column + 1) +
      ': unsupported runtime loader ' + name)
  }
  function literal(arg) {
    return t.isStringLiteral(arg) || (t.isTemplateLiteral(arg) && arg.expressions.length === 0)
  }
  function reads(path, key) {
    const parent = path.parent
    if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) &&
        parent.object === path.node) {
      return (parent.computed ? parent.property.value : parent.property.name) === key
    }
    const pattern = t.isVariableDeclarator(parent) ? parent.id :
      t.isAssignmentExpression(parent) ? parent.left : null
    return t.isObjectPattern(pattern) && pattern.properties.some(prop =>
      t.isObjectProperty(prop) && (prop.key.name ?? prop.key.value) === key)
  }
  babel.traverse(ast, {
    enter({node}) {
      const source = node.type === 'ImportExpression' ? node.source :
        t.isCallExpression(node) && t.isImport(node.callee) ? node.arguments[0] : null
      if (source && (bundled || !literal(source))) reject(node,'import()')
    },
    ReferencedIdentifier(path) {
      const {name} = path.node
      if (name === 'require' && !path.scope.getBinding(name)) {
        const call = path.parent
        if (bundled || !t.isCallExpression(call) || call.callee !== path.node ||
            call.arguments.length !== 1 || !literal(call.arguments[0])) reject(path.node,'require')
      }
      if (!['process','globalThis'].includes(name) || path.scope.getBinding(name)) return
      if (name === 'globalThis' && reads(path,'require')) reject(path.node,'globalThis.require')
      const receiver = name === 'process' ? path : reads(path,'process') ? path.parentPath : null
      // The virtual modules themselves are the only generated callers.
      if (receiver && (!bundled || name === 'globalThis') && reads(receiver,'getBuiltinModule')) {
        reject(path.node,'process.getBuiltinModule')
      }
    },
  })
}

// This is a conservative inventory of free references in participating
// modules. Binding names, strings and object property names are not globals.
const hostName = /^(?:window|document|ipc|navigator|location|localStorage|sessionStorage|indexedDB|WebAssembly|Worker|XMLHttpRequest|MutationObserver|matchMedia|getComputedStyle|Node|Element|HTML\w*Element|customElements)$/
// Only static, unbound right operands qualify. A constructor value cannot
// escape into application code. All supported nodes belong to the HTML tree.
const nodeTests = new Map([
  ['Node','#node'], ['Element','#element'], ['HTMLElement','#element'],
  ['HTMLInputElement','input'], ['HTMLButtonElement','button'], ['HTMLSelectElement','select'],
  ['HTMLTextAreaElement','textarea'], ['HTMLFormElement','form'], ['HTMLLabelElement','label'],
  ['HTMLAnchorElement','a'], ['HTMLSpanElement','span'], ['HTMLDivElement','div'],
])
export function globalUses(babel, code, module) {
  return hostReferences(babel, code, module).globals
}

const timer = /^(?:set|clear)(?:Timeout|Interval)$/
const inputEvents = new Set(['mousedown','mouseup','keydown','keyup'])
const windowEvents = new Set(['resize','focus','blur','scroll'])

// Verify the actual import edge. A tsconfig path or a baseUrl module named
// "rxjs" can implement a completely different function with the same name.
export function rxjsImporters(inputs, {tools, aot, source, ts, options}) {
  const modules = new Set()
  const root = join(tools,'node_modules/rxjs')
  const cache = ts.createModuleResolutionCache(source,
    path => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase(), options)
  for (const [name,input] of Object.entries(inputs)) {
    const file = resolve(tools,name)
    if (!within(aot,file) || !input.imports.some(edge =>
        edge.kind === 'import-statement' && edge.original === 'rxjs' && !edge.external &&
        within(root,resolve(tools,edge.path)))) continue
    // Missing JS output from a local alias can make esbuild fall back to
    // the package. Require the source compiler to agree on its identity.
    const mod = relative(aot,file)
    const resolved = ts.resolveModuleName('rxjs',join(source,mod),options,ts.sys,cache).resolvedModule
    if (resolved?.isExternalLibraryImport && within(root,resolved.resolvedFileName)) modules.add(slash(mod))
  }
  return modules
}

function fromEventName(t,path) {
  const call = path.parent
  if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) ||
      call.arguments.length !== 2 || call.arguments[0] !== path.node ||
      !t.isStringLiteral(call.arguments[1])) return
  const binding = path.scope.getBinding(call.callee.name)
  if (!unwrittenImport(binding) || !binding.path.isImportSpecifier() ||
      binding.path.parent.source.value !== 'rxjs' ||
      !t.isIdentifier(binding.path.node.imported,{name:'fromEvent'})) return
  const event = call.arguments[1].value
  if (inputEvents.has(event) || (path.node.name === 'window' && windowEvents.has(event))) return event
}

// Only a literal block alignment has a corresponding native operation.
// Preserve every argument at the call site, including optional chaining.
function scrollBlock(t, args) {
  const [options] = args
  if (args.length !== 1 || !t.isObjectExpression(options) || options.properties.length !== 1) return null
  const [property] = options.properties
  if (!t.isObjectProperty(property) || property.computed ||
      !(t.isIdentifier(property.key,{name:'block'}) || t.isStringLiteral(property.key,{value:'block'})) ||
      !t.isStringLiteral(property.value)) return null
  const block = property.value.value
  return ['nearest','start','center','end'].includes(block) ? block : null
}

function propertyRead(t, path) {
  const {node,parent} = path
  if (!path.isReferenced() || t.isUpdateExpression(parent) ||
      t.isUnaryExpression(parent, {operator:'delete'})) return false
  if (t.isForXStatement(parent) && parent.left === node) return false
  if (t.isObjectProperty(parent) && parent.value === node && path.parentPath.parentPath.isObjectPattern()) return false
  if (t.isArrayPattern(parent) || t.isRestElement(parent)) return false
  return parent.callee !== node && parent.tag !== node
}

// TypeScript emits (tmp = value) === null || tmp === void 0 ? void 0 :
// tmp.member for targets before ES2020. Recognize that exact expression.
// Keep the original JS so getters and the receiver are evaluated once.
function optionalGuard(t, node) {
  const empty = expr => t.isUnaryExpression(expr,{operator:'void'}) && t.isNumericLiteral(expr.argument,{value:0})
  if (!t.isConditionalExpression(node) || !empty(node.consequent) ||
      !t.isLogicalExpression(node.test,{operator:'||'})) return
  const {left,right} = node.test
  if (!t.isBinaryExpression(left,{operator:'==='}) || !t.isNullLiteral(left.right) ||
      !t.isAssignmentExpression(left.left,{operator:'='}) || !t.isIdentifier(left.left.left) ||
      !t.isBinaryExpression(right,{operator:'==='}) || !empty(right.right) ||
      !t.isIdentifier(right.left,{name:left.left.left.name})) return
  return {value:left.left.right, name:right.left.name}
}

// In a chained access TypeScript may also save an indexed result as a
// temporary receiver, as in (tmp = list[0]).focus.
function receiverPart(t,node) {
  if (t.isMemberExpression(node)) return 'object'
  if (t.isCallExpression(node)) return 'callee'
  if (t.isAssignmentExpression(node,{operator:'='}) && t.isIdentifier(node.left)) return 'right'
}

function optionalReceiver(t, path) {
  if (path.parent.alternate === path.node && optionalGuard(t,path.parent)) path = path.parentPath
  const assignment = path.parentPath
  if (!assignment.isAssignmentExpression() || assignment.node.right !== path.node) return path
  if (t.isMemberExpression(assignment.parent) && assignment.parent.object === assignment.node) {
    return assignment
  }
  const condition = assignment.parentPath?.parentPath?.parentPath
  const guard = optionalGuard(t,condition?.node)
  if (!guard || guard.value !== path.node) return path
  let use = condition.get('alternate')
  for (let part; (part = receiverPart(t,use.node));) use = use.get(part)
  return use.isIdentifier({name:guard.name}) ? use : path
}

// The optional method itself has a second guard and a .call(receiver,...)
// invocation. Only count the call when both temporaries agree.
function optionalMethod(t, node) {
  const guard = optionalGuard(t,node)
  if (!guard) return
  const invoke = node.alternate
  if (!t.isCallExpression(invoke) || !t.isMemberExpression(invoke.callee) || invoke.callee.computed ||
      !t.isIdentifier(invoke.callee.object,{name:guard.name}) ||
      !t.isIdentifier(invoke.callee.property,{name:'call'})) return
  const inner = optionalGuard(t,guard.value)
  const member = inner ? guard.value.alternate : guard.value
  if (!t.isMemberExpression(member) || member.computed ||
      !['focus','scrollIntoView','select'].includes(member.property.name)) return
  const receiver = t.isAssignmentExpression(member.object,{operator:'='}) ? member.object.left : member.object
  if (inner) {
    let base = member.object
    for (let part; (part = receiverPart(t,base));) base = base[part]
    if (!t.isIdentifier(base,{name:inner.name})) return
  }
  if (!t.isIdentifier(receiver) ||
      !t.isIdentifier(invoke.arguments[0],{name:receiver.name}) || receiver.name === guard.name) return
  return {member, args:invoke.arguments.slice(1)}
}

// Inspect direct operations on both a single match and a match selected
// from a collection. A later use through an alias is checked by the renderer.
function lookupProblem(t, result, method, nativeCalls) {
  const invocation = path => (t.isCallExpression(path.parent) || t.isOptionalCallExpression(path.parent)) &&
    path.parent.callee === path.node
  const operation = path => !path.node.computed && t.isIdentifier(path.node.property) ?
    path.node.property.name : '[computed]'
  const problem = property => 'unsupported ' + method + ' result operation ' + property
  result = optionalReceiver(t,result)
  if (method === 'querySelectorAll' && result.parent.object === result.node) {
    const access = result.parentPath
    const {computed,property} = access.node
    if (operation(access) === 'length' && propertyRead(t,access)) return
    if (computed && t.isNumericLiteral(property) && Number.isSafeInteger(property.value) &&
        property.value >= 0 && propertyRead(t,access)) result = access
    else if (operation(access) === 'item' && invocation(access) && access.parent.arguments.length === 1 &&
        !t.isSpreadElement(access.parent.arguments[0])) result = access.parentPath
    else return problem(operation(access))
    result = optionalReceiver(t,result)
  }
  // A closest() call yields another element. Apply the same checks to the
  // next operation, including downlevel optional chains and indexed results.
  while (result.parent.object === result.node && operation(result.parentPath) === 'closest') {
    const access = result.parentPath
    if (!invocation(access) || access.parent.arguments.length !== 1 ||
        t.isSpreadElement(access.parent.arguments[0])) return problem('closest')
    result = optionalReceiver(t,access.parentPath)
  }
  if (invocation(result) || result.parent.callee === result.node || result.parent.tag === result.node) {
    return problem('call')
  }
  if (result.parent.object !== result.node) return
  const access = result.parentPath
  const property = operation(access)
  const checked = nativeCalls.get(access.node)
  if (property === 'focus' && (invocation(access) || checked?.key === 'focus')) return
  if (property === 'select' && (checked?.key === 'select' ||
      (invocation(access) && !access.parent.arguments.length))) return
  if (property === 'matches' && invocation(access) &&
      access.parent.arguments.length === 1 && !t.isSpreadElement(access.parent.arguments[0])) return
  if ((property === 'offsetHeight' || property === 'offsetWidth') && propertyRead(t,access)) return
  // The alternate of a downlevel guard may not have been visited yet.
  // A method read alone cannot authorize a subsequent call.
  if (property === 'scrollIntoView' && (checked || invocation(access))) {
    if (checked ? checked.block : scrollBlock(t,access.parent.arguments)) return
    return 'scrollIntoView requires a literal block of nearest, start, center or end'
  }
  return problem(property)
}

// A zero-argument arrow can re-read the renderer tree on insertion or
// removal. Reject any use that would need records, a DOM node or an
// exposed observer object. Check the whole binding before editing it.
function childListPlan(t, path) {
  const {node} = path
  const decl = path.parentPath
  const [fn] = node.arguments
  if (!t.isIdentifier(node.callee,{name:'MutationObserver'}) || path.scope.getBinding('MutationObserver') ||
      node.arguments.length !== 1 || !t.isArrowFunctionExpression(fn) || fn.params.length ||
      !decl.isVariableDeclarator() || !t.isIdentifier(decl.node.id) ||
      !decl.parentPath.isVariableDeclaration({kind:'const'})) return
  const binding = decl.scope.getBinding(decl.node.id.name)
  if (!binding?.constant || binding.path !== decl) return
  const edits = [], roots = []
  for (const ref of binding.referencePaths) {
    const member = ref.parentPath
    if (!member.isMemberExpression() || member.node.object !== ref.node || member.node.computed ||
        !member.parentPath.isCallExpression() || member.parent.callee !== member.node) return
    const call = member.parent
    const method = member.node.property.name
    if (method === 'disconnect' && !call.arguments.length) {
      edits.push([member.node.property.start, member.node.property.end, 'stop'])
      continue
    }
    const [root,options] = call.arguments
    if (method !== 'observe' || call.arguments.length !== 2 ||
        !t.isMemberExpression(root) || root.computed || !t.isIdentifier(root.object,{name:'document'}) ||
        !t.isIdentifier(root.property,{name:'body'}) || ref.scope.getBinding('document') ||
        !t.isObjectExpression(options) || options.properties.length !== 2) return
    const required = new Set(['childList','subtree'])
    for (const p of options.properties) {
      if (!t.isObjectProperty(p) || p.computed || !t.isBooleanLiteral(p.value,{value:true}) ||
          !required.delete(t.isIdentifier(p.key) ? p.key.name : p.key.value)) return
    }
    roots.push(root.object)
    edits.push([call.start,call.end,ref.node.name + '.start()'])
  }
  if (roots.length) return {roots, edits, fn}
}

// Only interpret the window test when it guards this one capability. A
// bare "typeof window" in platform detection has different semantics.
function mediaGuard(t, path) {
  const {node} = path
  if (!path.parentPath.isIfStatement() || path.parent.test !== node || path.scope.getBinding('window')) return
  const {left, right, operator} = node
  const positive = operator === '&&'
  if (!positive && operator !== '||') return
  if (!t.isBinaryExpression(left,{operator:positive ? '!==' : '==='}) ||
      !t.isUnaryExpression(left.left,{operator:'typeof'}) ||
      !t.isIdentifier(left.left.argument,{name:'window'}) ||
      !t.isStringLiteral(left.right,{value:'undefined'})) return
  if (!positive && !t.isUnaryExpression(right,{operator:'!'})) return
  const member = positive ? right : right.argument
  if (t.isMemberExpression(member) && !member.computed &&
      t.isIdentifier(member.object,{name:'window'}) && t.isIdentifier(member.property,{name:'matchMedia'})) {
    return [left.left.argument,member.object]
  }
}

// The retained tree has one bootstrap host, not separate HTML and BODY
// elements. Only lower complete focus predicates that cannot expose either
// sentinel to application code. Preserve all other document operations.
function focusPredicate(t, {node,scope}) {
  const field = expr => t.isMemberExpression(expr,{computed:false}) &&
    t.isIdentifier(expr.object,{name:'document'}) ? expr.property.name : undefined
  let values
  if (t.isBinaryExpression(node) && ['===','!=='].includes(node.operator)) {
    values = [node.left,node.right]
    if (field(values[0]) === 'body') values.reverse()
    if (field(values[0]) !== 'activeElement' || field(values[1]) !== 'body') return
  } else if (t.isCallExpression(node) && t.isMemberExpression(node.callee,{computed:false}) &&
      t.isIdentifier(node.callee.property,{name:'includes'}) && t.isArrayExpression(node.callee.object) &&
      node.arguments.length === 1 && field(node.arguments[0]) === 'activeElement') {
    const items = node.callee.object.elements
    if (items.length !== 3 || !items.some(item => t.isNullLiteral(item)) ||
        !items.some(item => field(item) === 'body') || !items.some(item => field(item) === 'documentElement')) return
    values = [...items.filter(item => !t.isNullLiteral(item)),node.arguments[0]]
  } else return
  if (!scope.getBinding('document')) return values.map(value => value.object)
}

// A scalar read can use the stylesheet engine without exposing a document,
// a style object, a pseudo-element or a callable browser API.
function rootFontRead(t, node, scope) {
  const member = (expr,name) => t.isMemberExpression(expr,{computed:false}) &&
    t.isIdentifier(expr.property,{name})
  if (!member(node,'fontSize') || !t.isCallExpression(node.object)) return
  const {callee,arguments:args} = node.object
  const [root] = args
  if (args.length !== 1 || !member(root,'documentElement') ||
      !t.isIdentifier(root.object,{name:'document'}) || scope.getBinding('document')) return
  const owner = member(callee,'getComputedStyle') ? callee.object : callee
  if (!t.isIdentifier(owner,{name:callee === owner ? 'getComputedStyle' : 'window'}) ||
      scope.getBinding(owner.name)) return
  return [owner,root.object]
}

// Only lower a document availability check guarding this precise read.
// Other environment tests, callbacks and fallback expressions stay visible.
function rootFontGuard(t, {node,scope}) {
  const {test,consequent,alternate} = node
  if (!t.isBinaryExpression(test) || !['===','!=='].includes(test.operator) ||
      !t.isUnaryExpression(test.left,{operator:'typeof'}) ||
      !t.isIdentifier(test.left.argument,{name:'document'}) ||
      !t.isStringLiteral(test.right,{value:'undefined'})) return
  const literal = value => t.isNumericLiteral(value) || t.isStringLiteral(value) || t.isNullLiteral(value)
  const positive = test.operator === '!=='
  if (!literal(positive ? alternate : consequent)) return
  let value = positive ? consequent : alternate
  if (t.isLogicalExpression(value,{operator:'||'}) && literal(value.right)) value = value.left
  if (t.isCallExpression(value) && value.arguments.length === 1 &&
      t.isIdentifier(value.callee,{name:'parseFloat'}) && !scope.getBinding('parseFloat')) value = value.arguments[0]
  if (rootFontRead(t,value,scope)) return test.left.argument
}

// Inspect literal queries and numeric template slots, including a const
// binding in the current lexical scope. Validate actual values again at
// dispatch, without evaluating the application during compilation.
function mediaPattern(t, path) {
  const args = path.parent.arguments
  if (args.length !== 1) return
  let input = args[0]
  if (t.isIdentifier(input)) {
    const binding = path.scope.getBinding(input.name)
    if (!binding?.constant || binding.kind !== 'const' || !binding.path.isVariableDeclarator() ||
        !t.isIdentifier(binding.path.node.id)) return
    input = binding.path.node.init
  }
  if (t.isStringLiteral(input)) return parseMediaQuery(input.value) ? input.value : undefined
  if (!t.isTemplateLiteral(input)) return
  const parts = input.quasis.map(q => q.value.cooked)
  if (parts.some(p => p == null) || !parseMediaQuery(parts.join('1'))) return
  for (let i = 0; i < parts.length - 1; i++) {
    if (!/:\s*$/.test(parts[i]) || !/^px\s*\)/i.test(parts[i+1])) return
  }
  return parts.join('{value}')
}

// A bare window/document can only be bound in the value slot of this
// provider shape. Keep provider construction, token identity and any wrapper
// in the original program. The adapter supplies the retained renderer objects.
function hostProvider(t,path) {
  const prop = path.parent
  const object = path.parentPath.parent
  if (!t.isObjectProperty(prop) || prop.value !== path.node ||
      !t.isObjectExpression(object) || object.properties.length !== 2) return false
  const key = p => t.isObjectProperty(p) && !p.computed && !p.shorthand &&
    (t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) && p.key.value)
  if (key(prop) !== 'useValue') return false
  const token = object.properties.find(p=>key(p)==='provide')?.value
  if (!t.isIdentifier(token)) return false
  const binding = path.scope.getBinding(token.name)
  if (!binding || binding.constantViolations.length) return false
  if (binding.path.isImportSpecifier()) return true
  if (!binding.path.isVariableDeclarator() || binding.kind !== 'const') return false
  const {id,init} = binding.path.node
  if (!t.isIdentifier(id) || !t.isNewExpression(init) || !t.isIdentifier(init.callee)) return false
  const ctor = binding.path.scope.getBinding(init.callee.name)
  return !!ctor && !ctor.constantViolations.length && ctor.path.isImportSpecifier() &&
    t.isIdentifier(ctor.path.node.imported,{name:'InjectionToken'}) &&
    ctor.path.parent.source.value === '@angular/core'
}

// Only an adjacent, unconditional pair at the end of the entry can be
// represented by one lifetime policy. Never drop application logic or data
// access, even when a different listener also calls preventDefault().
function cancellationPair(t, program) {
  const pair = program.body.slice(-2)
  if (pair.length !== 2) return
  for (const [index,stmt] of pair.entries()) {
    if (!t.isExpressionStatement(stmt) || !t.isCallExpression(stmt.expression)) return
    const {callee,arguments:args} = stmt.expression
    if (!t.isMemberExpression(callee,{computed:false}) || !t.isIdentifier(callee.object,{name:'document'}) ||
        !t.isIdentifier(callee.property,{name:'addEventListener'}) || args.length !== 2 ||
        !t.isStringLiteral(args[0],{value:index === 0 ? 'dragover' : 'drop'})) return
    const handler = args[1]
    if (!t.isArrowFunctionExpression(handler) || handler.async || handler.params.length !== 1 ||
        !t.isIdentifier(handler.params[0]) || !t.isCallExpression(handler.body) ||
        handler.body.arguments.length !== 0) return
    const method = handler.body.callee
    if (!t.isMemberExpression(method,{computed:false}) ||
        !t.isIdentifier(method.object,{name:handler.params[0].name}) ||
        !t.isIdentifier(method.property,{name:'preventDefault'})) return
  }
  return pair
}

// Both passes use the same AST check. A reference alone does not imply a
// call. In particular, leave optional access, writes and aliases unresolved.
export function hostReferences(babel, code, module, imports, preload, gtkRejectDrops = false, importsRxjs = false) {
  const found = []
  const timerCalls = []
  const scrollSites = []
  const selectSites = []
  const edits = []
  const result = {globals:found, timerCalls, scrollSites, selectSites, code}
  if (!(preload && code.includes(preload.root)) &&
      !/\b(?:window|document|ipc|navigator|location|localStorage|sessionStorage|indexedDB|WebAssembly|Worker|XMLHttpRequest|MutationObserver|matchMedia|getComputedStyle|Node|Element|HTML\w*Element|customElements|globalThis|scrollIntoView|select|(?:set|clear)(?:Timeout|Interval))\b|\\u/.test(code)) return result
  const ast = babel.parseSync(code, {babelrc:false, configFile:false, sourceType:'unambiguous',
    parserOpts:{tokens:!!imports && code.includes('instanceof')}})
  const t = babel.types
  const aliases = new Map()
  const dropPair = gtkRejectDrops ? cancellationPair(t,ast.program) : undefined
  const childSites = new WeakSet()
  const mediaGuards = new WeakSet()
  const fontSites = new WeakSet()
  const focusSites = new WeakSet()
  const nativeCalls = new WeakMap()
  const writes = new WeakSet()
  // A template reference can reach an input without a global document
  // lookup. Leave the receiver intact and check the node at dispatch time.
  function noteSelect(member,args) {
    if (args.length) return
    // Downlevel optional chains can start at an unmapped temporary.
    const {line,column} = member.property.loc.start
    const site = {module,line,column:column + 1,key:'select'}
    selectSites.push(site)
    nativeCalls.set(member,site)
  }
  function noteScroll(node,member,args) {
    const {line,column} = node.loc.start
    const site = {module, line, column:column + 1, key:'scrollIntoView', block:scrollBlock(t,args)}
    scrollSites.push(site)
    nativeCalls.set(member,site)
  }
  function alias(path, exported) {
    if (!aliases.has(exported)) {
      const hint = exported === 'timers' ? 'nativeTimers' : 'nativeViewport'
      aliases.set(exported, path.scope.getProgramParent().generateUidIdentifier(hint).name)
    }
    return aliases.get(exported)
  }
  if (code.includes('MutationObserver') || code.includes('\\u')) babel.traverse(ast, {
    NewExpression(path) {
      const plan = childListPlan(t,path)
      if (!plan) return
      childSites.add(path.node.callee)
      for (const root of plan.roots) childSites.add(root)
      if (imports) edits.push(...plan.edits,
        [path.node.start,plan.fn.start,alias(path,'lookup') + '.watch('],
        [plan.fn.end,path.node.end,')'])
    },
  })
  function noteFocus(path) {
    const refs = focusPredicate(t,path)
    if (!refs) return
    for (const ref of refs) focusSites.add(ref)
    if (imports) {
      const negation = path.node.operator === '!==' ? '!' : ''
      edits.push([path.node.start,path.node.end,'(' + negation + alias(path,'lookup') + '.noFocusedElement())'])
    }
  }
  babel.traverse(ast, {
    BinaryExpression:noteFocus,
    'AssignmentExpression|ForInStatement|ForOfStatement'(path) {
      const left = path.node.left
      if (t.isVariableDeclaration(left)) return
      for (const [key,targets] of Object.entries(t.getBindingIdentifiers(left,true))) {
        if (!['window','document','navigator',preload?.root].includes(key) || path.scope.getBinding(key)) continue
        for (const node of targets) {
          writes.add(node)
          const {line,column} = node.loc.start
          found.push({module,line,column:column+1,key,reason:'cannot assign a native host binding'})
        }
      }
    },
    MemberExpression(path) {
      const refs = rootFontRead(t,path.node,path.scope)
      if (!refs || !propertyRead(t,path)) return
      for (const ref of refs) fontSites.add(ref)
      if (imports) edits.push([path.node.start,path.node.end,alias(path,'viewport') + '.rootFontSize'])
    },
    ConditionalExpression(path) {
      const {node} = path
      const guard = rootFontGuard(t,path)
      if (guard) {
        fontSites.add(guard)
        if (imports) edits.push([guard.start,guard.end,alias(path,'viewport')])
      }
      const call = optionalMethod(t,node)
      if (!call) return
      if (call.member.property.name === 'focus') nativeCalls.set(call.member,{key:'focus'})
      else if (call.member.property.name === 'select') noteSelect(call.member,call.args)
      else noteScroll(node,call.member,call.args)
    },
    LogicalExpression(path) {
      const guard = mediaGuard(t,path)
      if (guard) for (const node of guard) mediaGuards.add(node)
    },
    'CallExpression|OptionalCallExpression'(path) {
      noteFocus(path)
      const {node} = path
      // An application helper may receive a row as a parameter. Inventory
      // the call independently of any global lookup, without rewriting it.
      const member = node.callee
      if (!(t.isMemberExpression(member) || t.isOptionalMemberExpression(member)) ||
          member.computed) return
      if (t.isIdentifier(member.property,{name:'scrollIntoView'})) noteScroll(node,member,node.arguments)
      if (t.isIdentifier(member.property,{name:'select'})) noteSelect(member,node.arguments)
    },
    ReferencedIdentifier(path) {
      const name = path.node.name
      const exposed = name === preload?.root
      if (writes.has(path.node)) return
      if (!(exposed || hostName.test(name) || timer.test(name) || name === 'globalThis') || path.scope.getBinding(name)) return
      let key = name
      let plain = true
      let cursor = path
      while ((t.isMemberExpression(cursor.parent) || t.isOptionalMemberExpression(cursor.parent))
        && cursor.parent.object === cursor.node) {
        key += cursor.parent.computed ? '[computed]' : '.' + cursor.parent.property.name
        if (cursor.parent.computed || !t.isMemberExpression(cursor.parent)) plain = false
        cursor = cursor.parentPath
      }
      const {line, column} = path.node.loc.start
      const site = {module, line, column: column + 1, key}
      if (dropPair && name === 'document') {
        const first = dropPair[0].expression.callee.object === path.node
        if (first || dropPair[1].expression.callee.object === path.node) {
          found.push({...site,adapter:'rejectDrop',event:first ? 'dragover' : 'drop'})
          if (first && imports) edits.push([dropPair[0].start,dropPair[1].end,
            alias(path,'viewport') + '.rejectExternalDrops();'])
          return
        }
      }
      if (focusSites.has(path.node)) {
        found.push({...site,adapter:'focus'})
        return
      }
      const binary = path.parent
      if (nodeTests.has(name) && t.isBinaryExpression(binary,{operator:'instanceof'}) &&
          binary.right === path.node) {
        found.push({...site,adapter:'typeGuard'})
        if (imports) {
          // Retain the complete left expression, including parentheses around
          // sequences and independent edits such as document.activeElement.
          const operator = ast.tokens.find(token => token.type.label === 'instanceof' &&
            token.start >= binary.left.end && token.end <= path.node.start)
          if (!operator) throw Error('Cannot locate instanceof in ' + module + ':' + line)
          edits.push([binary.start,binary.start,alias(path,'lookup') + '.isNode(' +
            JSON.stringify(nodeTests.get(name)) + ',('], [operator.start,binary.end,'))'])
        }
        return
      }
      if (fontSites.has(path.node)) {
        found.push({...site,adapter:'rootFont'})
        return
      }
      if (mediaGuards.has(path.node)) {
        if (imports) edits.push([path.node.start,path.node.end,alias(path,'viewport')])
        found.push({...site,adapter:'media',guard:true})
        return
      }
      if (childSites.has(path.node)) {
        found.push({...site,adapter:'children'})
        return
      }
      const method = cursor === path ? name : cursor.node.property.name
      const direct = cursor === path || ((name === 'window' || name === 'document' || name === 'globalThis') &&
        cursor.node.object === path.node && t.isMemberExpression(cursor.node) && !cursor.node.computed)
      const call = t.isCallExpression(cursor.parent) && cursor.parent.callee === cursor.node
      if (importsRxjs && (name === 'window' || name === 'document') && cursor === path) {
        const event = fromEventName(t,path)
        if (event) {
          // Keep RxJS creation, lazy registration and teardown intact.
          site.adapter = 'event'
          site.event = event
          site.rxjs = true
          if (event === 'scroll') site.subscribes = true
          found.push(site)
          if (imports) edits.push([path.node.start,path.node.end,
            alias(path,name === 'window' ? 'viewport' : 'documentEvents')])
          return
        }
      }
      if ((name === 'window' || name === 'document') && cursor === path && hostProvider(t,path)) {
        found.push({...site,adapter:'hostValue'})
        if (imports) edits.push([path.node.start,path.node.end,alias(path,'hostValues') + '.' + name])
        return
      }
      if (plain && /^(?:window\.)?navigator\.(?:userAgent|language)(?:\.indexOf)?$/.test(key) &&
          (method === 'indexOf' ? call : propertyRead(t,cursor))) {
        found.push({...site,adapter:'navigator'})
        const receiver = name === 'window' ? path.parent : path.node
        if (imports) edits.push([receiver.start,receiver.end,alias(path,'hostValues') + '.navigator'])
        return
      }
      // Replace only the receiver of a direct operation. Arguments (including
      // nested host reads) retain their normal evaluation order and bindings.
      if (call && plain && name === 'document' &&
          /^document\.(body|documentElement)\.classList\.(add|remove|toggle|contains)$/.test(key)) {
        found.push({...site,adapter:'pageClass'})
        if (imports) {
          const classes = key.startsWith('document.body.') ? '.bodyClasses' : '.rootClasses'
          edits.push([cursor.node.start,cursor.node.end,alias(path,'viewport') + classes + '.' + method])
        }
        return
      }
      if (direct && name === 'document') {
        if (method === 'activeElement' && propertyRead(t, cursor)) site.adapter = 'lookup'
        if (method === 'hasFocus' && call && cursor.parent.arguments.length === 0) site.adapter = 'lookup'
        if (['getElementById','querySelector','querySelectorAll'].includes(method) &&
            call && cursor.parent.arguments.length === 1 &&
            !t.isSpreadElement(cursor.parent.arguments[0])) {
          const reason = lookupProblem(t,cursor.parentPath,method,nativeCalls)
          if (reason) site.reason = reason
          else site.adapter = 'lookup'
        }
      }
      if (direct && name !== 'document' && timer.test(method) && call) {
        site.adapter = 'timer'
        timerCalls.push(site)
      }
      if (name === 'window' && direct) {
        const parent = cursor.parent
        if (method === 'matchMedia' && call) {
          const pattern = mediaPattern(t,cursor)
          if (pattern) {
            site.adapter = 'media'
            site.query = pattern
          } else site.reason = 'matchMedia requires a supported viewport condition or dimension template'
        }
        const dimension = method === 'innerWidth' || method === 'innerHeight'
        if (dimension && propertyRead(t, cursor)) {
          site.adapter = 'viewport'
        }
        if ((method === 'onmousedown' || method === 'onmouseup' || method === 'onscroll') &&
            ((t.isAssignmentExpression(parent,{operator:'='}) && parent.left === cursor.node) ||
             propertyRead(t,cursor))) {
          site.event = method.slice(2)
          site.adapter = 'event'
          if (method === 'onscroll' && parent.left === cursor.node && t.isAssignmentExpression(parent) &&
              !t.isNullLiteral(parent.right)) site.subscribes = true
        }
      }
      if (direct && (name === 'window' || name === 'document') && call &&
          (method === 'addEventListener' || method === 'removeEventListener') &&
          t.isStringLiteral(cursor.parent.arguments[0])) {
        site.event = cursor.parent.arguments[0].value
        if (name === 'window' && site.event === 'resize') site.adapter = 'viewport'
        else if (name === 'window' && (site.event === 'focus' || site.event === 'blur')) site.adapter = 'event'
        else if (name === 'window' && site.event === 'scroll') {
          site.adapter = 'event'
          const callback = cursor.parent.arguments[1]
          if (method === 'addEventListener' && callback && !t.isNullLiteral(callback)) site.subscribes = true
        } else if (inputEvents.has(site.event)) site.adapter = 'event'
      }
      const field = exposed && plain && Object.hasOwn(preload.fields,key) ? preload.fields[key] : undefined
      if (field?.kind === 'appVersion') {
        if (call && !cursor.parent.arguments.length && !path.scope.getBinding('Promise') && name !== 'Promise') {
          site.adapter = 'preload'
          if (imports) edits.push([cursor.parent.start, cursor.parent.end,
            '(Promise.resolve(' + JSON.stringify(field.value) + '))'])
        }
      } else if (field && propertyRead(t,cursor)) {
        site.adapter = 'preload'
        if (imports) edits.push([cursor.node.start, cursor.node.end, field.kind === 'launch' ?
          alias(path,'launchFlags') + '[' + JSON.stringify(key) + ']' : '(' + field.value + ')'])
      } else if (site.adapter && imports) {
        const exported = site.adapter === 'timer' ? 'timers' : site.adapter === 'lookup' ? 'lookup' :
          name === 'document' ? 'documentEvents' : 'viewport'
        edits.push([cursor.node.start, cursor.node.end, alias(path,exported) + '.' + method])
      }
      if (hostName.test(name) || exposed) found.push(site)
      if (!site.adapter && timer.test(name)) found.push(site)
      if (!site.adapter && name === 'globalThis') {
        const access = path.parent
        if (t.isUnaryExpression(access, {operator:'typeof'})) return
        if (access.object !== path.node || !access.property) {
          // A detached receiver could escape this module's timer pool.
          found.push(site)
        } else {
          const first = access.computed ? access.property.value : access.property.name
          if (first === undefined || first === 'globalThis' || first === preload?.root ||
              timer.test(first) || hostName.test(first)) found.push(site)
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
      const file = imports[name === 'timers' ? 'timers' : name === 'launchFlags' ? 'launch' : 'viewport']
      if (!file) throw Error('Missing host link for ' + name)
      code += '\nimport { ' + name + ' as ' + alias + ' } from ' + JSON.stringify(file) + ';\n'
    }
    result.code = code
  }
  return result
}

export async function inspectGraph({require, tools, aot, source, emitted, options, preload, gtkRejectDrops}, platform) {
  const {build} = require('esbuild')
  const babel = require('@babel/core')
  const linker = (await import(pathToFileURL(require.resolve('@angular/compiler-cli/linker/babel')).href)).default
  const partialLibraries = []
  const externalImports = []
  const ts = require('typescript')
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
        if (platform?.animations && args.path === '@angular/platform-browser/animations' &&
            args.kind === 'import-statement') return {path: platform.animations}
        if (platform?.zone && args.path === 'zone.js' && args.kind === 'import-statement') return {path: platform.zone}
        const kind = platformImport(args.path)
        if (!kind) return
        const edge = {module: display(args.importer), specifier: args.path, kind}
        if (kind === 'node') {
          // A project's path mapping or baseUrl can shadow a built-in. Only
          // accept a match from the project's own AOT output here.
          if (within(aot,args.importer) && (options.paths || options.baseUrl)) {
            const local = projectBuiltin(ts,args.path,args.importer,options,source,aot)
            if (local) return {path:local}
          }
          edge.syntax = args.kind
          edge.binding = builtinBinding(args.path,args.kind)
          if (platform && edge.binding) {
            externalImports.push(edge)
            return {namespace:'native-builtin',path:edge.binding}
          }
        }
        if (platform) throw Error('Unsupported runtime import ' + args.path + ' in ' + display(args.importer))
        externalImports.push(edge)
        // Record, never replace with empty modules. This graph is not executable.
        return {path: args.path, external: true}
      })
      ctx.onLoad({namespace:'native-builtin', filter: /.*/}, ({path}) => {
        // Both spellings resolve to one CommonJS module, including for
        // callable exports such as EventEmitter and Stream.
        const name = JSON.stringify(path)
        return {loader:'js', contents:
          'module.exports = process.getBuiltinModule(' + name + ');\n' +
          'if (module.exports == null) throw Error("Unavailable native module " + ' + name + ');'}
      })
      ctx.onLoad({namespace:'file', filter: /.*/}, async ({path}) => {
        if (within(aot, path)) {
          const input = platform && /\.[cm]?js$/.test(path) ? readFileSync(path,'utf8') : undefined
          if (input !== undefined) checkLoaders(babel,input,display(path))
          if (input !== undefined && !platform.zone) {
            const code = input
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
          if (input !== undefined) {
            const entry = platform.entryCode !== undefined && path === join(aot,emitted)
            if (!entry && !platform.hostModules.has(display(path))) return
            const code = entry ? platform.entryCode : input
            const linked = hostReferences(babel, code, display(path), {
              launch:platform.launch && slash(platform.launch),
              timers:slash(join(platform.directory,'workspace/timers.js')),
              viewport:slash(join(platform.directory,'workspace/viewport.js')),
            }, preload, gtkRejectDrops && path === join(aot,emitted), platform.rxjsModules.has(display(path)))
            if (linked.globals.some(site => !site.adapter)) throw Error('Unresolved host access in ' + display(path))
            return {contents:linked.code, loader:'js', resolveDir:dirname(path)}
          }
          return
        }
        if (platform && within(platform.directory, path)) return
        if (!within(join(tools, 'node_modules'), path)) throw Error('Dependency outside external tools')
        if (!/\.[cm]?js$/.test(path)) return
        const code = readFileSync(path, 'utf8')
        if (platform) checkLoaders(babel,code,display(path))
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
  const inputs = Object.keys(result.metafile.inputs).filter(p => !p.startsWith('native-builtin:'))
    .map(p => resolve(tools, p)).sort()
  externalImports.sort((a, b) => a.module.localeCompare(b.module) || a.specifier.localeCompare(b.specifier) ||
    (a.syntax ?? '').localeCompare(b.syntax ?? ''))
  const application = inputs.filter(file => within(aot, file))
  const rxjs = rxjsImporters(result.metafile.inputs,{tools,aot,source,ts,options})
  if (!application.includes(join(aot, emitted))) throw Error('AOT entry missing from JS graph')
  if (platform) {
    for (const name of platform.rxjsModules) {
      if (!rxjs.has(name)) throw Error('RxJS event target import changed during native link in ' + name)
    }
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
    checkLoaders(babel,result.outputFiles[0].text,'application.js',true)
    return {code: result.outputFiles[0].text, dependencies, application: application.map(display),
      builtins:externalImports}
  }
  const globals = []
  const timerCalls = []
  const scrollSites = []
  const selectSites = []
  for (const file of application) {
    if (!/\.[cm]?js$/.test(file)) continue
    const refs = hostReferences(babel, readFileSync(file,'utf8'), display(file), undefined, preload,
      gtkRejectDrops && file === join(aot,emitted), rxjs.has(display(file)))
    globals.push(...refs.globals)
    timerCalls.push(...refs.timerCalls)
    scrollSites.push(...refs.scrollSites)
    selectSites.push(...refs.selectSites)
  }
  return {applicationModules: application.length, dependencies: inputs.length - application.length,
    partialLibraries: partialLibraries.sort((a, b) => a.module.localeCompare(b.module)),
    externalImports, globals, timerCalls, scrollSites, selectSites, jsWarnings: result.warnings.length}
}
