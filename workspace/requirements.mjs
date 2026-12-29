import {existsSync, readFileSync} from 'node:fs'
import {SourceMap} from 'node:module'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'

// Only consult ngc sidecars in the new output directory. Never follow a
// sourceMappingURL comment or report a guessed location from an earlier token.
export function withLocations(sites, {aot, source}) {
  const maps = new Map()
  return sites.map(site => {
    const path = join(aot, site.module + '.map')
    if (!maps.has(path)) {
      maps.set(path, existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path,'utf8'))) : null)
    }
    const entry = maps.get(path)?.findEntry(site.line - 1, site.column - 1)
    if (!entry?.originalSource || entry.generatedLine !== site.line - 1 ||
        entry.generatedColumn !== site.column - 1) return site
    const original = resolve(dirname(path), entry.originalSource)
    const file = relative(source, original)
    if (!file || isAbsolute(file) || file === '..' || file.startsWith('..' + sep) ||
        !existsSync(original)) return site
    return {...site, source:{file:file.split(sep).join('/'),
      line:entry.originalLine + 1, column:entry.originalColumn + 1}}
  })
}

export class NativeRequirementsError extends Error {
  constructor(requirements, emitted) {
    const {imports, globals} = requirements
    const diagnostics = [
      ...imports.map(dep => [dep.module, dep.module + ': ' + dep.specifier +
        (dep.syntax ? ' (' + dep.syntax + ')' : '')]),
      ...globals.map(site => {
        const {file,line,column} = site.source ?? {...site,file:site.module}
        return [site.module, file + ':' + line + ':' + column + ' ' + site.key +
          (site.event === undefined ? '' : '(' + JSON.stringify(site.event) + ')') +
          (site.reason ? ' (' + site.reason + ')' : '')]
      }),
    ]
    const first = diagnostics.filter(([file]) => file === emitted)
    const rest = diagnostics.filter(([file]) => file !== emitted)
    super('Unsupported host requirements. See requirements.json (' + diagnostics.length + ' sites)\n' +
      [...first,...rest].slice(0, 20).map(([,message]) => message).join('\n'))
    this.requirements = requirements
  }
}
