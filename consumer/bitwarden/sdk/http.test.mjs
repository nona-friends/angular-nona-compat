import assert from 'node:assert/strict'
import { SdkRequest, passwordLogin, sdkFetch, testOrigin } from './http.js'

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
} finally {
  globalThis.fetch = originalFetch
  delete process.env.NONA_BITWARDEN_TEST_PORT
}
console.log('PASS delayed response isolation, duplicate device refusal, one retry and cleanup after failure')
