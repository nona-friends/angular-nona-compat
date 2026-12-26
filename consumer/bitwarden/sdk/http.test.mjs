import assert from 'node:assert/strict'
import { SdkRequest, deviceRequest, passwordLogin, sdkFetch, selectTestOrigin, testOrigin, testOrigins } from './http.js'

// Hold a response across two consecutive attempts with the same device.
// No socket, external service or credential is needed for this test.
process.env.NONA_BITWARDEN_TEST_PORT = '49871'
const origin = testOrigin()
const device = '00000000-0000-4000-9000-000000000001'
const signal = new AbortController().signal
const form = 'client_id=desktop&grant_type=password&deviceIdentifier=' + device
const fields = 'twoFactorToken=246810&twoFactorProvider=0&twoFactorRemember=0'
const send = (body = form) => sdkFetch(new SdkRequest(origin + '/identity/connect/token', {method:'POST', body}))
const response = () => Response.json({error:'invalid_grant'}, {status:400})
const originalFetch = globalThis.fetch
let prompts = 0, posts = 0, repeats = 0
const challenge = async () => { prompts++; return fields }
const held = Promise.withResolvers()
globalThis.fetch = async (url, init) => {
  assert.equal(url, origin + '/identity/connect/token')
  posts++
  if (posts === 1) return held.promise
  if (init.body === form + '&' + fields) repeats++
  return response()
}
try {
  let prior
  await passwordLogin(origin, device, signal, challenge, async () => {
    prior = send()
  })
  await passwordLogin(origin, device, signal, challenge, async () => {
    held.resolve(response())
    await prior
    await send('client_id=send&grant_type=send_access')
    await send(form.slice(0, -1) + '2')
    assert.equal(prompts, 0)
    await assert.rejects(passwordLogin(origin, device, signal, challenge, send), /busy test device/)
    assert.equal((await send()).status, 400)
    assert.equal(prompts, 1)
    assert.equal(repeats, 1)
    await send()
  })
  await assert.rejects(passwordLogin(origin, device, signal, challenge, async () => {
    throw Error('Synthetic cancellation')
  }), /Synthetic cancellation/)
  await send()
  assert.equal(prompts, 1)
  assert.equal(repeats, 1)
  assert.equal(posts, 7)
  const token = 'x'.repeat(43)
  const before = posts
  for (const args of [[origin, '', 'list'], [origin + '/other', token, 'list'],
    [origin, token, 'list', device], [origin, token, 'current', device + '/other'],
    [origin, token, 'deactivate', 'invalid'], [origin, token, 'login', device]]) {
    await assert.rejects(deviceRequest(...args), /isolated device|Invalid device/)
  }
  for (const [method, path] of [['GET', '/devices'], ['GET', '/devices/identifier/' + device],
    ['POST', '/devices/' + device + '/deactivate']]) {
    await assert.rejects(sdkFetch(new SdkRequest(origin + '/api' + path, {method})), /isolated test endpoint/)
  }
  assert.equal(posts, before)
  await deviceVerification()
  await isolatedOrigins()
} finally {
  globalThis.fetch = originalFetch
  delete process.env.NONA_BITWARDEN_TEST_PORT
  delete process.env.NONA_BITWARDEN_TEST_ALT_PORT
}
console.log('PASS delayed response isolation, duplicate device refusal, one retry and cleanup after failure')

async function isolatedOrigins() {
  const env = process.env
  const alternate = 'http://127.0.0.1:49872'
  for (const port of ['49871', '00080', '1023', '65536', '49872/', '49872\n', ' 49872', alternate]) {
    env.NONA_BITWARDEN_TEST_ALT_PORT = port
    assert.deepEqual(testOrigins(), [origin])
    assert.equal(selectTestOrigin(alternate), false)
  }
  env.NONA_BITWARDEN_TEST_ALT_PORT = '49872'
  delete env.NONA_BITWARDEN_TEST_PORT
  assert.deepEqual(testOrigins(), [])
  assert.equal(testOrigin(), null)
  assert.equal(selectTestOrigin(alternate), false)
  env.NONA_BITWARDEN_TEST_PORT = '49871'
  assert.deepEqual(testOrigins(), [origin, alternate])
  for (const invalid of ['http://localhost:49872', alternate + '/api', 'http://127.0.0.1:49873', null]) {
    assert.equal(selectTestOrigin(invalid), false)
  }
  await passwordLogin(origin, device, signal, challenge, async () => {
    assert.equal(selectTestOrigin(alternate), false)
  })
  const pending = Promise.withResolvers()
  let requests = 0
  globalThis.fetch = async url => {
    requests++
    assert.equal(url, origin + '/identity/connect/token')
    return pending.promise
  }
  const tokenRequest = send()
  assert.equal(selectTestOrigin(alternate), false)
  pending.resolve(response())
  await tokenRequest
  assert.equal(selectTestOrigin(alternate), true)
  assert.equal(testOrigin(), alternate)
  await assert.rejects(send(), /isolated test endpoint/)
  assert.equal(requests, 1)
  env.NONA_BITWARDEN_TEST_ALT_PORT = '49873'
  assert.equal(testOrigin(), null)
  assert.equal(selectTestOrigin(origin), false)
  env.NONA_BITWARDEN_TEST_ALT_PORT = '49872'
  assert.equal(selectTestOrigin(origin), true)
  assert.equal(testOrigin(), origin)
  console.log('PASS loopback selection, port bounds, device and request lockout, retired origins and changed configuration')
}

async function deviceVerification() {
  const resendUrl = origin + '/api/accounts/resend-new-device-otp'
  const direct = () => sdkFetch(new SdkRequest(resendUrl, {method:'POST', body:'{}'}))
  const email = 'transport-test@example.invalid'
  const verifier = 'A'.repeat(41) + '+/='
  const identity = form + '&username=' + encodeURIComponent(email) + '&password=' + encodeURIComponent(verifier)
  const otp = 'newDeviceOtp=147258'
  const verify = {error:'invalid_grant', DeviceVerified:false, ErrorModel:{Message:'new device verification required'}}
  const mfa = {error:'invalid_grant', error_description:'Two factor required.',
    TwoFactorProviders:['0'], TwoFactorProviders2:{0:null}}
  let tokenPosts = 0, resends = 0, steps = 0, resendReply, oldResend
  let tokenReply = (body, index) => {
    assert.ok(index <= 3 && body === [identity, identity + '&' + otp, identity + '&' + otp + '&' + fields][index - 1])
    // Repeat the MFA challenge even after the answer. There must be no fourth POST.
    return index === 1 ? verify : mfa
  }
  globalThis.fetch = async (url, init) => {
    assert.ok(init.method === 'POST' && init.redirect === 'error')
    if (url === resendUrl) {
      resends++
      const headers = new Headers(init.headers)
      assert.ok(!headers.has('authorization') && !headers.has('cookie') &&
        headers.get('content-type') === 'application/json' && headers.get('x-test-device') === device)
      const data = JSON.parse(init.body)
      assert.ok(Object.keys(data).length === 2 && data.email === email && data.masterPasswordHash === verifier)
      return resendReply.promise
    }
    assert.ok(url === origin + '/identity/connect/token')
    return Response.json(tokenReply(init.body, ++tokenPosts), {status:400})
  }
  const run = (prompt, body = identity) => passwordLogin(origin, device, signal, prompt, () => send(body))
  await assert.rejects(direct(), /isolated test endpoint/)
  resendReply = Promise.withResolvers()
  const result = await run(async (payload, resend) => {
    if (++steps === 1) {
      assert.ok(payload.DeviceVerified === false && typeof resend === 'function')
      oldResend = resend
      await assert.rejects(direct(), /isolated test endpoint/)
      const first = resend(signal)
      const parallel = assert.rejects(resend(signal), /No pending device code/)
      resendReply.resolve(Response.json({}))
      await Promise.all([first, parallel])
      await assert.rejects(resend(signal), /No pending device code/)
      return otp
    }
    assert.ok(steps === 2 && payload.TwoFactorProviders2 && !resend)
    await assert.rejects(oldResend(signal), /No pending device code/)
    return fields
  })
  assert.ok(result.status === 400 && steps === 2 && tokenPosts === 3 && resends === 1)
  await assert.rejects(oldResend(signal), /No pending device code/)

  tokenReply = () => verify
  steps = tokenPosts = 0
  await run(async (_, resend) => {
    steps++
    assert.ok(typeof resend === 'function')
    await assert.rejects(oldResend(signal), /No pending device code/)
    return otp
  })
  assert.ok(steps === 1 && tokenPosts === 2)
  for (const invalid of [fields, otp + '&' + fields, otp + '&' + otp, 'newDeviceOtp=12345', [otp]]) {
    tokenPosts = 0
    await run(() => invalid)
    assert.equal(tokenPosts, 1)
  }
  for (const prefilled of [otp, fields]) {
    tokenPosts = 0
    await run(() => assert.fail('Prompted on a prefilled form'), identity + '&' + prefilled)
    assert.equal(tokenPosts, 1)
  }
  console.log('PASS bounded device then MFA, repeated challenge, direct, concurrent and duplicate resend refusal')

  // Only the SDK password form may supply the two fields for the anonymous resend.
  for (const malformed of [form, identity + '&username=duplicate', identity + '&password=duplicate',
    identity + '&%75sername=duplicate', identity + '&%70assword=duplicate',
    identity.replace('example.invalid', 'other.invalid'), identity.replace('%2B', '+'),
    identity.replace('%3D', ''), identity.replace('%40', '%ZZ')]) {
    let checked = false
    await run(async (_, resend) => {
      await assert.rejects(resend(signal), /Invalid login form|Invalid test identity|URI malformed/)
      checked = true
      return null
    }, malformed)
    assert.ok(checked && resends === 1)
  }
  const login = new AbortController()
  tokenPosts = 0
  await passwordLogin(origin, device, login.signal, async (_, resend) => {
    login.abort()
    await assert.rejects(resend(signal), /No pending device code/)
    return otp
  }, () => send(identity))
  assert.ok(tokenPosts === 1 && resends === 1)
  // A late successful response must neither authorize another POST nor
  // reopen a callback belonging to a completed password login.
  resendReply = Promise.withResolvers()
  tokenPosts = 0
  let pending
  await run((_, resend) => {
    oldResend = resend
    pending = resend(signal)
    return otp
  })
  resendReply.resolve(Response.json({}))
  await assert.rejects(pending, /Expired device login/)
  await assert.rejects(oldResend(signal), /No pending device code/)
  assert.ok(tokenPosts === 1 && resends === 2)
  console.log('PASS invalid resend form and late response after closing the device prompt')
}
