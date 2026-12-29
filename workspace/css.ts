// Based on the CSS engine from angular-nona-compat cda92a310f49cba9a1482f7f40abc84197d314cb.
import { TreeNode, type TreeMatches } from '../src/tree.js';
import {parseMediaQuery} from './media-query.mjs';

type Declaration = { name: string; value: string; important: boolean };
type Compound = { tests: ((node: TreeNode) => boolean)[]; specificity: number };
type Selector = { parts: Compound[]; combinators: string[]; specificity: number; surface?: TreeNode };
type Media = { test: (width: number, height: number) => boolean; active: boolean };
type Rule = { selector: Selector; declarations: Declaration[]; media?: Media };
type Candidate = Declaration & { specificity: number };

// Split only at CSS delimiters outside quoted strings and functional values.
function split(source: string, delimiter: string): string[] {
  const result: string[] = [];
  let start = 0, depth = 0, quote = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === delimiter && depth === 0) { result.push(source.slice(start, i)); start = i + 1; }
  }
  result.push(source.slice(start));
  return result;
}

function declarations(source: string): Declaration[] {
  return split(source, ';').flatMap(part => {
    const colon = part.indexOf(':');
    if (colon < 0) return [];
    const name = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    return name && value ? [{name: name.startsWith('--') ? name : name.toLowerCase(),
      value: value.replace(/\s*!important\s*$/i, '').trim(), important: /!important\s*$/i.test(value)}] : [];
  });
}

function compound(source: string, scope?: TreeNode, surface?: TreeNode): Compound | null {
  const tests: Compound['tests'] = [];
  let specificity = 0;
  const tag = /^[\w-]+|^\*/.exec(source);
  if (tag) {
    if (tag[0] !== '*') {
      const name = tag[0].toLowerCase();
      tests.push(node => node.name === name);
      specificity++;
    }
    source = source.slice(tag[0].length);
  }
  while (source) {
    const idOrClass = /^([.#])([\w-]+)/.exec(source);
    const attr = /^\[([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]/.exec(source);
    const pseudo = /^:(root|scope|hover|focus|focus-within|disabled|enabled|checked|invalid|read-only|first-child|last-child)(?![\w-])/.exec(source);
    const functionName = /^:(not|is|where|has)\(/.exec(source);
    if (idOrClass) {
      const [, prefix, name] = idOrClass;
      tests.push(prefix === '#' ? node => node.id === name : node => node.classList.contains(name));
      specificity += prefix === '#' ? 1000000 : 1000;
      source = source.slice(idOrClass[0].length);
    } else if (attr) {
      const name = attr[1], value = attr[2] ?? attr[3] ?? attr[4];
      tests.push(node => {
        // Angular can set these reflected attributes via a property binding.
        if (name === 'disabled' && node.properties.has('disabled')) {
          return node.ownDisabled && (value === undefined || value === '');
        }
        const property = name === 'tabindex' ? 'tabIndex' : name;
        if (['type','tabIndex','href'].includes(property) && node.properties.has(property)) {
          return value === undefined || String(node.properties.get(property)) === value;
        }
        return node.hasAttribute(name) && (value === undefined || node.getAttribute(name) === value);
      });
      specificity += 1000; source = source.slice(attr[0].length);
    } else if (functionName) {
      let end = functionName[0].length, depth = 1, quote = '';
      for (; end < source.length && depth; end++) {
        const ch = source[end];
        if (ch === '\\') { end++; continue; }
        if (quote) { if (ch === quote) quote = ''; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '(') depth++;
        if (ch === ')') depth--;
      }
      if (depth) return null;
      const name = functionName[1];
      const choices: Selector[] = [];
      for (const argument of split(source.slice(functionName[0].length, end - 1), ',')) {
        const parsed = parseSelector(argument.trim(), scope, surface);
        if (!parsed) return null;
        choices.push(parsed);
      }
      if (name === 'has') {
        // Descendant (unanchored) compounds only. Relative/complex :has selectors need an anchored matcher.
        if (choices.some(choice => choice.parts.length !== 1)) return null;
        const visit = (node: TreeNode): boolean => node.children.some(child => child.kind === 'element' && (choices.some(choice => matches(child, choice)) || visit(child)));
        tests.push(visit);
      } else tests.push(node => name === 'not' ? !choices.some(choice => matches(node, choice)) : choices.some(choice => matches(node, choice)));
      specificity += name === 'where' ? 0 : Math.max(...choices.map(choice => choice.specificity));
      source = source.slice(end);
    } else if (pseudo) {
      const name = pseudo[1];
      if (name === 'scope' && !scope) return null;
      tests.push(node => {
        const focus = node.ownerDocument?.activeElement ?? null;
        switch (name) {
          case 'root': return scope ? node.ownerDocument?.host === node : node === surface?.parent;
          case 'scope': return node === scope;
          case 'hover': return node.properties.get('native:hover') === true;
          case 'focus': return focus === node;
          case 'focus-within': {
            if (surface && (node === surface || node === surface.parent)) {
              const host = surface.children[0];
              return !!host?.contains(host.ownerDocument?.activeElement ?? null);
            }
            return node.contains(focus);
          }
          case 'disabled': return node.disabled;
          case 'enabled': return ['button','input','select','textarea','option'].includes(node.name) && !node.disabled;
          case 'checked': return node.checked;
          case 'invalid': return node.classList.contains('ng-invalid') || Boolean(node.properties.get('validationMessage'));
          case 'read-only': return scope
            ? !['input','n-input','textarea'].includes(node.name) || node.readOnly
            : node.name !== 'input' && node.name !== 'textarea' || node.properties.get('readOnly') === true;
          case 'first-child': return node.parent?.children.find(child => child.kind === 'element') === node;
          case 'last-child': return node.parent?.children.filter(child => child.kind === 'element').at(-1) === node;
          default: return false;
        }
      });
      specificity += 1000; source = source.slice(pseudo[0].length);
    } else return null;
  }
  return {tests, specificity};
}

function parseSelector(source: string, scope?: TreeNode, surface?: TreeNode): Selector | null {
  const pieces: string[] = [], combinators: string[] = [];
  let current = '', depth = 0, quote = '', next = '';
  for (const ch of source.trim()) {
    if (quote) { current += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (!depth && (/\s/.test(ch) || '>+~'.includes(ch))) {
      if (current) { pieces.push(current); current = ''; }
      if ('>+~'.includes(ch)) {
        if (!pieces.length || (next && next !== ' ')) return null;
        next = ch;
      }
      else if (!next) next = ' ';
      continue;
    }
    if (next) { combinators.push(next); next = ''; }
    current += ch;
  }
  if (current) pieces.push(current);
  if (depth || quote || next || !pieces.length || combinators.length !== pieces.length - 1) return null;
  const parts: Compound[] = [];
  for (const piece of pieces) {
    const item = compound(piece, scope, surface);
    if (!item) return null;
    parts.push(item);
  }
  return {parts, combinators, surface, specificity: parts.reduce((sum, item) => sum + item.specificity, 0)};
}

function matches(node: TreeNode, selector: Selector, index = selector.parts.length - 1): boolean {
  if (!selector.parts[index].tests.every(test => test(node))) return false;
  if (index === 0) return true;
  const relation = selector.combinators[index - 1];
  // Only stylesheet matching walks beyond the application host. Element
  // queries and the Angular renderer continue to see their original tree.
  const parentOf = (item: TreeNode) => item.parent ??
    (item === selector.surface?.parent ? null : selector.surface ?? null);
  if (relation === '>') {
    const parent = parentOf(node);
    return parent !== null && matches(parent, selector, index - 1);
  }
  if (relation === '+' || relation === '~') {
    const siblings = node.parent?.children;
    if (!siblings) return false;
    for (let i = siblings.indexOf(node) - 1; i >= 0; i--) {
      const sibling = siblings[i];
      if (sibling.kind !== 'element') continue;
      if (matches(sibling, selector, index - 1)) return true;
      if (relation === '+') return false;
    }
    return false;
  }
  for (let parent = parentOf(node); parent; parent = parentOf(parent)) if (matches(parent, selector, index - 1)) return true;
  return false;
}

const inherited = new Set(['color', 'font-family', 'font-size', 'font-weight', 'line-height', 'text-align', 'white-space']);
export function cssName(name: string) { return name.startsWith('--') ? name : name.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()); }

// Validate the full list before testing any candidate, even when the first
// branch would match. All alternatives share the same original scope.
export function selectorMatcher(scope: TreeNode, selector: string) {
  if (typeof selector !== 'string') throw Error('Expected a native selector string');
  const choices = split(selector, ',').map(source => {
    const parsed = parseSelector(source.trim(), scope);
    if (!parsed) throw Error('Unsupported native query selector ' + selector);
    return parsed;
  });
  return (node: TreeNode) => node.kind === 'element' && choices.some(choice => matches(node, choice));
}

// A selector list is a union. Visit each element once in tree order. Only
// queries from the application level can return the bootstrap host itself.
function collect(root: TreeNode, selector: string, includeRoot: boolean, first: boolean) {
  const test = selectorMatcher(root, selector);
  const result: TreeNode[] = [];
  const stack = includeRoot ? [root] : [...root.children].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kind !== 'element') continue;
    if (test(node)) {
      result.push(node);
      if (first) break;
    }
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return result;
}

export function queryDescendant(root: TreeNode, selector: string, includeRoot = false): TreeNode | null {
  return collect(root, selector, includeRoot, true)[0] ?? null;
}

export function queryDescendants(root: TreeNode, selector: string, includeRoot = false): TreeMatches {
  const nodes = collect(root, selector, includeRoot, false);
  // Membership and order are fixed. The matched objects remain live.
  Object.defineProperty(nodes, 'item', {value: (index:number) => nodes[index >>> 0] ?? null});
  return Object.freeze(nodes) as TreeMatches;
}

export function pixels(raw: string): number | undefined {
  return /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)px)$/i.test(raw) ? parseFloat(raw) : undefined;
}

export class StyleEngine {
  readonly diagnostics = new Set<string>();
  // Resolve page typography separately from widget and component styles.
  private readonly page = new TreeNode('element','html');
  private readonly surface = new TreeNode('element','body');
  onPageChange?: () => void;
  readonly bodyClasses = this.classes(this.surface);
  readonly rootClasses = this.classes(this.page);
  rootFontPixels(): number {
    const raw = this.computed(this.page).get('font-size');
    if (raw === undefined || raw === 'medium') return 16;
    const size = pixels(raw);
    if (size !== undefined && Number.isFinite(size)) return size;
    throw Error('Unsupported root font-size: ' + raw);
  }
  private readonly stylesheets = new Set<string>();
  private readonly rules: Rule[] = [];
  private readonly media = new Set<Media>();
  private width = 0;
  private height = 0;
  private frame?: Map<TreeNode,Map<string,string>>;
  beginFrame(){ this.frame=new Map(); }
  endFrame(){ this.frame=undefined; }
  constructor(sheets: readonly string[] = [], readonly enabled = true) {
    this.surface.parent = this.page;
    this.page.children.push(this.surface);
    for (const sheet of sheets) this.add(sheet);
  }

  // Reuse the page selector contexts for injected document values. The
  // Angular root remains independent and never acquires a synthetic parent.
  pageContext() {
    const body = this.surface, documentElement = this.page;
    Object.defineProperty(body, 'classList', {value:this.bodyClasses, writable:false});
    Object.defineProperty(documentElement, 'classList', {value:this.rootClasses, writable:false});
    body.contains = node => node === body || !!body.children[0]?.contains(node);
    documentElement.contains = node => node === documentElement || body.contains(node);
    return {body, documentElement};
  }

  attachHost(host?: TreeNode) {
    // CSS :has and :focus-within can inspect the app from the page. Keep this
    // link one-way so the Angular host never acquires a synthetic parent.
    this.surface.children.length = 0;
    if (host) this.surface.children.push(host);
    this.frame?.clear();
  }

  private classes(node: TreeNode) {
    const current = () => new Set((node.getAttribute('class') || '').split(/[\t\n\f\r ]+/).filter(Boolean));
    const validate = (name: string) => {
      if (!name || /[\t\n\f\r ]/.test(name)) throw new SyntaxError('Invalid page class token');
    };
    const update = (add: boolean, names: string[]) => {
      const values = names.map(name => String(name));
      values.forEach(validate);
      const tokens = current();
      let changed = false;
      for (const name of values) {
        if (tokens.has(name) === add) continue;
        if (add) tokens.add(name); else tokens.delete(name);
        changed = true;
      }
      if (!changed) return;
      node.setAttribute('class',[...tokens].join(' '));
      this.frame?.clear();
      if (!node.ownerDocument?.invalidate) this.onPageChange?.();
    };
    return {
      add: (...names:string[]) => update(true,names),
      remove: (...names:string[]) => update(false,names),
      contains: (name:string) => current().has(String(name)),
      toggle(name:string,force?:boolean) {
        const key = String(name);
        const add = force === undefined ? !current().has(key) : Boolean(force);
        update(add,[key]);
        return add;
      },
    };
  }

  pageHidden(): boolean {
    return [this.page,this.surface].some(node => {
      const style = this.computed(node);
      return style.get('display') === 'none' || style.get('visibility') === 'hidden';
    });
  }

  scrollLocks(): {x:boolean; y:boolean} {
    const html = this.computed(this.page);
    const body = this.computed(this.surface);
    const hidden = (axis:string) => {
      const root = html.get(axis);
      return (root && root !== 'visible' ? root : body.get(axis)) === 'hidden';
    };
    return {x:hidden('overflow-x'),y:hidden('overflow-y')};
  }

  setViewport(width: number, height: number): boolean {
    if (this.width === width && this.height === height) return false;
    // A component stylesheet can arrive after a resize, even if no existing
    // rule changed. Evaluate it against the latest native dimensions.
    this.width = width;
    this.height = height;
    let changed = false;
    for (const media of this.media) {
      const active = media.test(width, height);
      if (active !== media.active) {
        media.active = active;
        changed = true;
      }
    }
    if (changed) this.frame?.clear();
    return this.enabled && changed;
  }

  add(sheet: string) {
    if (this.stylesheets.has(sheet)) return;
    this.stylesheets.add(sheet);
    this.parseRules(sheet);
    this.frame?.clear();
  }

  private parseRules(sheet: string, media?: Media) {
    const source = sheet.replace(/^\s*@charset\s+(?:"utf-8"|'utf-8')\s*;/i, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    let start = 0, open = -1, depth = 0, quote = '';
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (ch === '\\') { i++; continue; }
      if (quote) { if (ch === quote) quote = ''; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === ';' && depth === 0) { this.diagnostics.add('Unsupported CSS statement: ' + source.slice(start, i).trim()); start = i + 1; }
      if (ch === '{') { if (depth++ === 0) open = i; continue; }
      if (ch !== '}' || --depth !== 0) continue;
      const header = source.slice(start, open).trim();
      const body = source.slice(open + 1, i);
      start = i + 1;
      if (/^@media(?![\w-])/i.test(header)) {
        const query = parseMediaQuery(header.slice(6).trim());
        if (!query) {
          this.diagnostics.add('Unsupported CSS rule: ' + header);
          continue;
        }
        const test: Media['test'] = media ? (w, h) => media.test(w, h) && query(w, h) : query;
        this.parseRules(body, {test, active: test(this.width, this.height)});
        continue;
      }
      if (header.startsWith('@')) { this.diagnostics.add('Unsupported CSS rule: ' + header); continue; }
      const values = declarations(body);
      for (const raw of split(header, ',')) {
        const selector = parseSelector(raw, undefined, this.surface);
        if (!selector) this.diagnostics.add('Unsupported CSS selector: ' + raw.trim());
        else if (values.length) {
          // Track only effective conditions attached to rules. An enclosing
          // query toggling on its own need not invalidate an inactive child.
          if (media) this.media.add(media);
          this.rules.push({selector, declarations: values, media});
        }
      }
    }
    if (depth !== 0) this.diagnostics.add('Unterminated CSS rule');
  }

  compute(node: TreeNode, parent = new Map<string, string>()): Map<string, string> {
    const result = new Map<string, string>();
    if (!this.enabled) return result;
    for (const [name, value] of parent) if (name.startsWith('--') || inherited.has(name)) result.set(name, value);
    if (node.kind !== 'element') return result;
    const winners = new Map<string, Candidate>();
    const offer = (declaration: Declaration, specificity: number, key = declaration.name): void => {
      if (key === 'overflow') {
        // Cascade by axis, but keep the shorthand intact until var() has
        // resolved. A fallback or a variable can supply one or two values.
        offer(declaration,specificity,'overflow-x');
        offer(declaration,specificity,'overflow-y');
        return;
      }
      const prior = winners.get(key);
      if (!prior || (declaration.important === prior.important ? specificity >= prior.specificity : declaration.important)) {
        winners.set(key, {...declaration, specificity});
      }
    };
    for (const {selector, declarations, media} of this.rules) {
      if (media?.active === false || !matches(node, selector)) continue;
      for (const item of declarations) offer(item, selector.specificity);
    }
    for (const [name, value] of node.styles) for (const item of declarations(cssName(name) + ':' + value)) offer(item, Number.MAX_SAFE_INTEGER);
    for (const [name, item] of winners) if (name.startsWith('--')) result.set(name, item.value);
    // Variables are computed where declared, before their values are inherited.
    for (const [name] of winners) {
      if (!name.startsWith('--')) continue;
      const value = this.resolve(result.get(name)!, result, [name]);
      if (value === null) result.delete(name); else result.set(name, value);
    }
    for (const [name, item] of winners) {
      if (name.startsWith('--')) continue;
      if (item.value === 'inherit' || (item.value === 'unset' && inherited.has(name))) {
        if (parent.has(name)) result.set(name, parent.get(name)!); else result.delete(name); continue;
      }
      if (item.value === 'initial' || item.value === 'unset') { result.delete(name); continue; }
      const value = this.resolve(item.value, result, []);
      if (value !== null && (name === 'overflow-x' || name === 'overflow-y')) {
        const parts = value.trim().toLowerCase().split(/\s+/);
        if (parts.length > (item.name === 'overflow' ? 2 : 1)) {
          this.diagnostics.add('Unsupported CSS overflow: ' + value);
          continue;
        }
        result.set(name, name === 'overflow-y' && parts[1] ? parts[1] : parts[0]);
        continue;
      }
      if (name === 'font-size' && value !== null && node === this.page) {
        // On the root itself all three units use the initial font size.
        const relative = /^(\d+(?:\.\d+)?|\.\d+)(rem|em|%)$/i.exec(value);
        if (relative) {
          result.set(name, (16 * Number(relative[1]) / (relative[2] === '%' ? 100 : 1)) + 'px');
          continue;
        }
      }
      if (value !== null) result.set(name, value); else if (!inherited.has(name)) result.delete(name);
    }
    return result;
  }

  computed(node: TreeNode): Map<string, string> {
    const cached=this.frame?.get(node);
    if (cached) return cached;
    const parent = node.parent ?? (node === this.page ? null : this.surface);
    const inheritedStyle = parent ? this.computed(parent) : undefined;
    const result=this.compute(node, inheritedStyle);
    // The native window has a single page surface. A body background takes
    // precedence over the page canvas, even across different shorthands.
    if ((parent === this.page || parent === this.surface) && !result.has('background') && !result.has('background-color')) {
      const canvas = inheritedStyle?.get('background-color') ?? inheritedStyle?.get('background');
      if (canvas) result.set('background-color',canvas);
    }
    if (parent === this.surface) {
      // The body and app host share one GTK box. Keep body layout defaults
      // while allowing the actual host to override them.
      for (const key of ['padding','gap','display','flex-direction','visibility']) {
        if (!result.has(key) && inheritedStyle?.has(key)) result.set(key,inheritedStyle.get(key)!);
      }
    }
    this.frame?.set(node,result);
    return result;
  }

  private resolve(value: string, variables: Map<string, string>, path: string[]): string | null {
    const index = value.indexOf('var(');
    if (index < 0) return value;
    let end = index + 4, depth = 1;
    for (; end < value.length && depth; end++) { if (value[end] === '(') depth++; if (value[end] === ')') depth--; }
    if (depth) return null;
    const [name, ...fallback] = split(value.slice(index + 4, end - 1), ',');
    const key = name.trim();
    const variable = path.includes(key) ? undefined : variables.get(key);
    const resolved = variable === undefined ? null : this.resolve(variable, variables, [...path, key]);
    const replacement = resolved ?? (fallback.length ? this.resolve(fallback.join(',').trim(), variables, path) : null);
    if (replacement === null) { this.diagnostics.add('Unresolved CSS variable: ' + key); return null; }
    return this.resolve(value.slice(0, index) + replacement + value.slice(end), variables, path);
  }
}
