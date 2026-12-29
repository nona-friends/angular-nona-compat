// Same module entry for Node and Nona. The Python driver owns the disposable
// loopback account. No Angular, SDK binary, browser globals or service process.
import { passwordLogin, readServerConfig, sdkFetch, SdkHeaders, SdkRequest, selectTestOrigin, testOrigin, testOrigins } from './http.js'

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

function factorFields(payload, resend) {
  check(resend === undefined && payload.error === 'invalid_grant' &&
    payload.TwoFactorProviders?.length === 1 && payload.TwoFactorProviders[0] === '0' &&
    Object.keys(payload.TwoFactorProviders2).length === 1 && payload.TwoFactorProviders2['0'] === null)
  return 'twoFactorToken=246810&twoFactorProvider=0&twoFactorRemember=0'
}

async function checkSession(response, url) {
  check(response.ok && response.status === 200 && response.url === url)
  check(response.headers.get('content-type') === 'application/json' &&
    Object.fromEntries(response.headers.entries())['cache-control'] === 'no-store')
  await readStream(response.body, response.bytes)
  const session = JSON.parse(await response.text())
  check(session.token_type === 'Bearer' && typeof session.access_token === 'string' && session.access_token.length > 0)
}

async function expectResendRejected(resend, signal) {
  let rejected = false
  try { await resend(signal) } catch { rejected = true }
  check(rejected)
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

  const alternate = testOrigins()[1]
  check(alternate && alternate !== origin && selectTestOrigin(alternate) && testOrigin() === alternate)
  let stale = false
  try { await sdkFetch(new SdkRequest(origin + '/api/config', { method: 'GET' })) }
  catch { stale = true }
  check(stale)
  const empty = await readServerConfig(alternate, controller.signal)
  check(!empty.settings.disableUserRegistration && !empty.settings.enableEmailVerification)
  check(selectTestOrigin(origin) && testOrigin() === origin)
  console.log('Transport environments checked')

  const device = '00000000-0000-4000-8000-000000000001'
  const headers = new SdkHeaders()
  headers.append('Content-Type', 'application/x-www-form-urlencoded; charset=utf-8')
  const url = origin + '/identity/connect/token'
  const form = identity => 'grant_type=password&client_id=desktop&scope=api%20offline_access' +
    '&' + identity + '&deviceIdentifier=' + device + '&deviceType=8&deviceName=Transport%20fixture'
  const body = form('username=hint_test-1%40example.invalid&password=fixture')
  const request = new SdkRequest(url, { method: 'POST', headers, body, signal: controller.signal })
  let attempts = 0
  const response = await passwordLogin(origin, device, controller.signal, async (payload, resend) => {
    check(++attempts === 1)
    const fields = factorFields(payload, resend)
    console.log('Transport challenge checked')
    return fields
  }, () => sdkFetch(request))
  check(attempts === 1)
  await checkSession(response, url)
  console.log('Transport retry checked')

  // Structural fixture only. The Python side checks the exact decoded JSON,
  // including literal +, / and = characters from the form-encoded placeholder.
  const encoded = form('username=hint_test%2D1%40example.invalid&password=' + 'A'.repeat(40) + '%2B%2FA%3D')
  const second = new SdkRequest(url, { method: 'POST', headers, body: encoded, signal: controller.signal })
  let steps = 0
  let previousResend
  const resultAfterDevice = await passwordLogin(origin, device, controller.signal, async (payload, resend) => {
    if (++steps === 1) {
      check(payload.error === 'invalid_grant' && payload.DeviceVerified === false &&
        payload.ErrorModel?.Message === 'new device verification required' &&
        !payload.TwoFactorProviders2 && typeof resend === 'function')
      previousResend = resend
      await resend(controller.signal)
      await expectResendRejected(resend, controller.signal)
      console.log('Transport device resend checked')
      return 'newDeviceOtp=147258'
    }
    check(steps === 2)
    return factorFields(payload, resend)
  }, () => sdkFetch(second))
  check(steps === 2 && second.init.body === encoded)
  await checkSession(resultAfterDevice, url)
  await expectResendRejected(previousResend, controller.signal)
  previousResend = undefined
  console.log('Transport device and authenticator checked')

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
