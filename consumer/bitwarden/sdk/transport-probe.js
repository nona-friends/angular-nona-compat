// Same module entry for Node and Nona. The Python driver owns the disposable
// loopback account. No Angular, SDK binary, browser globals or service process.
import { passwordLogin, readServerConfig, sdkFetch, SdkHeaders, SdkRequest, testOrigin } from './http.js'

function check(condition) {
  if (!condition) throw Error('Transport contract failed')
}

async function readStream(stream, expected) {
  const reader = stream.getReader()
  let offset = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      check(value instanceof Uint8Array && value.length > 0)
      for (const byte of value) check(expected[offset++] === byte)
    }
  } finally { reader.releaseLock() }
  check(offset === expected.length && !stream.locked)
}

async function run() {
  const origin = testOrigin()
  check(origin && typeof document === 'undefined' && typeof window === 'undefined')
  console.log('Transport entered')

  const text = 'Профиль 🔒'
  const encoder = new TextEncoder()
  const bytes = encoder.encode(text)
  const backing = new Uint8Array(bytes.length + 2)
  const view = backing.subarray(1, backing.length - 1)
  const result = encoder.encodeInto(text, view)
  check(result.read === text.length && result.written === 19 && bytes.length === 19)
  check(backing[0] === 0 && backing[backing.length - 1] === 0)
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  check(decoder.decode() === '' && decoder.decode(view) === text)
  let rejected = false
  try { decoder.decode(new Uint8Array([0xc2])) } catch { rejected = true }
  check(rejected)
  console.log('Transport UTF-8 checked')

  await readStream(new Blob([view]).stream(), bytes)
  console.log('Transport Blob checked')
  const random = new Uint8Array(10).subarray(1, 9)
  check(globalThis.crypto.getRandomValues(random).byteLength === 8)
  console.log('Transport random view checked')

  const controller = new AbortController()
  const config = await readServerConfig(origin, controller.signal)
  check(config.settings.disableUserRegistration && !config.settings.enableEmailVerification)
  console.log('Transport config checked')

  const device = '00000000-0000-4000-8000-000000000001'
  const headers = new SdkHeaders()
  headers.append('Content-Type', 'application/x-www-form-urlencoded; charset=utf-8')
  const url = origin + '/identity/connect/token'
  const body = 'grant_type=password&client_id=desktop&scope=api%20offline_access' +
    '&username=hint_test-1%40example.invalid&password=fixture&deviceIdentifier=' + device +
    '&deviceType=8&deviceName=Transport%20fixture'
  const request = new SdkRequest(url, { method: 'POST', headers, body, signal: controller.signal })
  let attempts = 0
  const response = await passwordLogin(origin, device, controller.signal, async payload => {
    check(++attempts === 1 && payload.error === 'invalid_grant' &&
      payload.TwoFactorProviders?.length === 1 && payload.TwoFactorProviders[0] === '0' &&
      Object.keys(payload.TwoFactorProviders2).length === 1 && payload.TwoFactorProviders2['0'] === null)
    console.log('Transport challenge checked')
    return 'twoFactorToken=246810&twoFactorProvider=0&twoFactorRemember=0'
  }, () => sdkFetch(request))
  check(attempts === 1 && response.ok && response.status === 200 && response.url === url)
  check(response.headers.get('content-type') === 'application/json' &&
    Object.fromEntries(response.headers.entries())['cache-control'] === 'no-store')
  await readStream(response.body, response.bytes)
  const session = JSON.parse(await response.text())
  check(session.token_type === 'Bearer' && typeof session.access_token === 'string' && session.access_token.length > 0)
  console.log('Transport retry checked')

  // Reuse the same device without issuing another request. The previous
  // passwordLogin must have released its pending challenge in finally.
  check(await passwordLogin(origin, device, controller.signal, null, async () => true))
  controller.abort()
  let cancelled = false
  try { await readServerConfig(origin, controller.signal) } catch { cancelled = true }
  check(controller.signal.aborted && cancelled)
  console.log('Transport closed')
}

run().catch(() => {
  console.log('Transport failed')
  process.exitCode = 1
})
