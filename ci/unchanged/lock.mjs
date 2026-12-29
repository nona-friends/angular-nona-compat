import assert from 'node:assert/strict'

// Select build dependencies from the upstream lock without installing other
// applications in the monorepo. Keep nested versions at their original paths.
export function buildProfile(lock, names) {
  assert.equal(lock.lockfileVersion, 3)
  const selected = {}
  function include(key) {
    if (Object.hasOwn(selected, key)) return
    const entry = lock.packages[key]
    assert.ok(entry?.resolved?.startsWith('https://registry.npmjs.org/') &&
      /^sha(512|384|256)-/.test(entry.integrity), 'Missing registry integrity for ' + key)
    selected[key] = entry
    const deps = {...entry.dependencies, ...entry.peerDependencies, ...entry.optionalDependencies}
    for (const name of Object.keys(deps)) {
      let parent = key
      for (;;) {
        const child = (parent ? parent + '/' : '') + 'node_modules/' + name
        if (Object.hasOwn(lock.packages, child)) {
          include(child)
          break
        }
        if (!parent) {
          assert.ok(entry.optionalDependencies?.[name] || entry.peerDependenciesMeta?.[name]?.optional,
            'Missing dependency of ' + key + ': ' + name)
          break
        }
        parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/node_modules/')))
      }
    }
  }
  const dependencies = {}
  for (const name of names) {
    const key = 'node_modules/' + name
    include(key)
    dependencies[name] = selected[key].version
  }
  const manifest = {name: 'external-aot-tools', private: true, dependencies}
  return {
    manifest,
    lock: {name: manifest.name, lockfileVersion: 3, requires: true,
      packages: {'': {name: manifest.name, dependencies}, ...selected}},
  }
}
