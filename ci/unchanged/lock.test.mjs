import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildProfile} from './lock.mjs'

const pkg = {resolved: 'https://registry.npmjs.org/example/-/example.tgz',
  integrity: 'sha512-fixture', version: '1.0.0'}
const upstream = {lockfileVersion: 3, packages: {
  'node_modules/@scope/compiler': {...pkg, dependencies: {a: '1', peer: '1'}},
  'node_modules/@scope/compiler/node_modules/a': {...pkg, peerDependencies: {peer: '1'},
    optionalDependencies: {missing: '1'}, dependencies: {'@scope/nested': '1'}},
  'node_modules/@scope/compiler/node_modules/@scope/nested': pkg,
  'node_modules/peer': {...pkg, dependencies: {'@scope/compiler': '1'}},
  'node_modules/a': {...pkg, version: '2.0.0'},
  'node_modules/unrelated': {link: true},
}}

test('select the locked transitive graph without changing the upstream lock', () => {
  const before = structuredClone(upstream)
  const {manifest, lock} = buildProfile(upstream, ['@scope/compiler'])
  assert.deepEqual(manifest.dependencies, {'@scope/compiler': '1.0.0'})
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/@scope/compiler',
    'node_modules/@scope/compiler/node_modules/@scope/nested',
    'node_modules/@scope/compiler/node_modules/a', 'node_modules/peer'])
  assert.deepEqual(upstream, before)
})

test('reject unpinned, linked or missing build dependencies', () => {
  for (const name of ['unrelated', 'missing']) {
    assert.throws(() => buildProfile(upstream, [name]), /Missing registry integrity/)
  }
  const broken = structuredClone(upstream)
  delete broken.packages['node_modules/peer']
  assert.throws(() => buildProfile(broken, ['@scope/compiler']), /Missing dependency/)
  broken.packages['node_modules/peer'] = {...pkg, integrity: undefined}
  assert.throws(() => buildProfile(broken, ['@scope/compiler']), /Missing registry integrity/)
})
