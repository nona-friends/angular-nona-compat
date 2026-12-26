import { createHash } from 'node:crypto'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// SDK 0.2.0-main.1389, JS target only. wasm2js replaces its ArrayBuffer on
// growth but does not detach the original. Reacquire both generated views.
// Do not apply to other revisions or the Node/WebAssembly entry points.
export async function adaptViews(directory, network = false) {
  const path = resolve(directory, 'bitwarden_wasm_internal_bg.js')
  const source = await readFile(path, 'utf8')
  const digest = createHash('sha256').update(source).digest('hex')
  if (digest !== '5fc3292762bb89e575d77c4e5d9ce31edd24e0a35d8bddbd6928eed647b8724f') {
    throw Error('Unexpected SDK binding revision')
  }
  let adapted = source
  for (const view of ['cachedDataViewMemory0', 'cachedUint8ArrayMemory0']) {
    const guard = 'if (' + view + ' === null || '
    if (adapted.split(guard).length !== 2) throw Error('Unexpected memory view guard')
    adapted = adapted.replace(guard, guard + view + '.buffer !== wasm.memory.buffer || ')
  }
  if (network) {
    await copyFile(new URL('./http.js', import.meta.url), resolve(directory, 'nona-http.js'))
    adapted = '// Adapt only the SDK network bindings for the local test service.\n' +
      "import { SdkHeaders as Headers, SdkRequest as Request, SdkResponse as Response, sdkFetch as fetch } from './nona-http.js'\n" +
      adapted
  }
  await writeFile(path, '// Modified for Nona on 2026-12-26. Refresh views after wasm2js buffer replacement.\n' + adapted)
}
