import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { adaptViews } from './memory.mjs'

const require = createRequire(new URL('../../../matrix/21/package.json', import.meta.url))
const { build } = require('esbuild')
const out = resolve('out/sdk-probe')
await mkdir(out, {recursive: true})
const archive = resolve(process.argv[2] ?? 'out/sdk.tgz')
const integrity = 'Dr2Vb8u+AQF+N+te3NflA10/FeIx4d+G9K4Q4um0cwdvKDgHx2NhbgSJnq8b1vjRtpFm8LZkoMIPqD/ppEr4Ow=='
if (createHash('sha512').update(await readFile(archive)).digest('base64') !== integrity) {
  throw Error('SDK does not match the pinned upstream lockfile')
}
execFileSync('tar', ['-xzf', archive, '-C', out])
await adaptViews(resolve(out, 'package'))
await copyFile(new URL('./probe.js', import.meta.url), resolve(out, 'main.js'))
const outfile = resolve(out, 'probe.js')
const result = await build({
  entryPoints: [resolve(out, 'main.js')], outfile, bundle: true, format: 'iife',
  platform: 'neutral', target: 'es2022', metafile: true, minifyWhitespace: true,
  banner: { js: "console.log('SDK bundle entered');" },
})
if (Object.keys(result.metafile.inputs).some(path => path.endsWith('.wasm') || path.includes('/node/'))) {
  throw Error('Expected the JS fallback only')
}
const expected = [
  'SDK bundle entered', 'SDK fallback loaded', 'SDK initialized', 'SDK settings constructed',
  'SDK client constructed', 'SDK views refreshed after growth',
  'SDK generator returned a valid length', 'SDK closed',
]
const markers = []
const context = {
  WebAssembly: undefined, crypto: { getRandomValues: array => globalThis.crypto.getRandomValues(array) },
  TextEncoder, TextDecoder,
  console: { log(line) {
    if (line !== expected[markers.length]) throw Error('Unexpected SDK output')
    markers.push(line)
    console.log(line)
  } },
}
try {
  runInNewContext(await readFile(outfile, 'utf8'), context, { timeout: 30000 })
} catch (error) {
  console.error('SDK control failed', error.name)
  process.exitCode = 1
}
if (markers.length !== expected.length) process.exitCode = 1
if (!process.exitCode) await writeFile(resolve(out, 'control.log'), markers.join('\n') + '\n')
