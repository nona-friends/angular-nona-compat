// Shared by the AOT host audit and the native CSS and event adapters.
// Only dimensions of the content area are known. Unknown device or OS
// preferences must remain visible in diagnostics, even in comma lists.
/** @typedef {(width:number, height:number) => boolean} Condition */

/** @param {string} value @returns {Condition | null} */
export function parseMediaQuery(value) {
  if (typeof value !== 'string') return null
  /** @type {Condition[]} */
  const alternatives = []
  for (const group of value.toLowerCase().split(',')) {
    const parts = group.trim().split(/\s+and\s+/)
    /** @type {Condition[]} */
    const conditions = []
    const type = parts[0]
    if (type === 'screen' || type === 'all' || type === 'print') {
      parts.shift()
      if (type === 'print') conditions.push(() => false)
    }
    for (const part of parts) {
      const orientation = /^\(\s*orientation\s*:\s*(portrait|landscape)\s*\)$/.exec(part)
      if (orientation) {
        conditions.push((w,h) => (w > h) === (orientation[1] === 'landscape'))
        continue
      }
      const size = /^\(\s*(?:(min|max)-)?(width|height)\s*:\s*(\d+(?:\.\d+)?|\.\d+)(px)?\s*\)$/.exec(part)
      if (!size) return null
      const limit = Number(size[3])
      if (!Number.isFinite(limit) || (limit !== 0 && !size[4])) return null
      conditions.push((w,h) => {
        const dimension = size[2] === 'width' ? w : h
        return size[1] === 'min' ? dimension >= limit : size[1] === 'max' ? dimension <= limit : dimension === limit
      })
    }
    alternatives.push((w,h) => conditions.every(condition => condition(w,h)))
  }
  return (width,height) => alternatives.some(test => test(width,height))
}
