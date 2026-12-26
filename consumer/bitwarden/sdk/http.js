// The SDK's generated fetch bindings require three constructors absent in
// Nona 0.38. Use module-local values only. Do not install browser globals.
// The UI selects only between fixture ports supplied at startup. A second
// port cannot enable networking in an otherwise offline process.
function loopback(port) {
  if (typeof port !== 'string' || !/^[1-9][0-9]{3,4}$/.test(port) ||
      Number(port) < 1024 || Number(port) > 65535) return null
  return 'http://127.0.0.1:' + port
}

export function testOrigins() {
  const env = typeof process === 'undefined' ? undefined : process.env
  const primary = loopback(env?.NONA_BITWARDEN_TEST_PORT)
  if (!primary) return []
  const alternate = loopback(env?.NONA_BITWARDEN_TEST_ALT_PORT)
  return alternate && alternate !== primary ? [primary, alternate] : [primary]
}

// Each Desktop process has one active environment. Never redirect an SDK
// request to a new host. Reject the old URL as soon as the choice changes.
let selected = null
export function testOrigin() {
  const [primary, alternate] = testOrigins()
  if (!selected) return primary ?? null
  return selected.primary === primary && selected.alternate === alternate ? selected.origin : null
}

export function selectTestOrigin(origin) {
  const [primary, alternate] = testOrigins()
  if (!alternate || !testOrigin() || (origin !== primary && origin !== alternate) || challenges.size) return false
  for (const path of requests.values()) if (path !== '/api/config') return false
  selected = {primary, alternate, origin}
  return true
}

const limit = 8 * 1024 * 1024
const deviceId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const requests = new Map()
const allowed = [
  /^POST \/identity\/(?:accounts\/(?:prelogin\/password|register\/finish)|connect\/token)$/,
  /^POST \/identity\/accounts\/register\/send-verification-email$/,
  /^GET \/api\/(?:accounts\/(?:profile|revision-date)|sync\?excludeDomains=true)$/,
  /^GET \/api\/config$/,
  /^POST \/api\/accounts\/password-hint$/,
  /^POST \/api\/(?:sends|ciphers|folders)$/,
  /^POST \/api\/sends\/access$/,
  /^POST \/api\/(?:fixture\/organizations|ciphers\/create)$/,
  /^POST \/api\/ciphers\/(?:import|import-organization\?organizationId=[0-9a-f-]{36})$/,
  /^POST \/api\/organizations\/[a-f0-9-]{36}\/collections$/,
  /^(?:PUT|DELETE) \/api\/organizations\/[a-f0-9-]{36}\/collections\/[a-f0-9-]{36}$/,
  /^PUT \/api\/ciphers\/[a-f0-9-]{36}\/(?:share|shared-folders_v2)$/,
  /^(?:PUT|GET|DELETE) \/api\/(?:sends|ciphers|folders)\/[a-f0-9-]{36}(?:\/(?:delete|restore))?$/i,
]

export function cancelRequests(scope = 'all') {
  for (const [controller, path] of requests) {
    // Anonymous Send and account login are mutually exclusive. The initial
    // config read is independent and can overlap either screen.
    if (scope === 'recipient' && path !== '/identity/connect/token' && path !== '/api/sends/access') continue
    controller.abort()
  }
}

export class SdkHeaders extends Map {
  append(name, value) {
    const key = name.toLowerCase()
    this.set(key, this.has(key) ? this.get(key) + ', ' + value : value)
  }
}

export class SdkRequest {
  constructor(url, init) {
    this.url = url
    this.init = init
  }
}

class SdkResponse {
  constructor(response, bytes, requestUrl) {
    // The SDK parses the URL on its error path. Synthetic responses and
    // some non-browser transports omit it. Redirects are forbidden here.
    this.url = requestUrl
    this.status = response.status
    this.headers = response.headers
    this.ok = response.ok
    this.bytes = bytes
    this.body = response.body ? new Blob([bytes]).stream() : null
  }
  async arrayBuffer() { return this.bytes.buffer }
  async text() { return new TextDecoder('utf-8', { fatal: true }).decode(this.bytes) }
}
export { SdkResponse }

async function receive(response) {
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const parts = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw Error('Oversized test response')
      }
      parts.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

// The pinned PasswordLoginRequest has no fields for these verification
// steps. Keep the original SDK operation open. No login form or entered
// code is stored in the device lookup table.
const challenges = new Map()
export async function passwordLogin(origin, device, signal, challenge, login) {
  if (!origin || origin !== testOrigin() || !device || challenges.has(device) || signal.aborted) {
    throw Error('Unknown or busy test device')
  }
  const entry = { origin, signal, challenge, used: false }
  challenges.set(device, entry)
  try { return await login() }
  finally { challenges.delete(device) }
}

async function resendDeviceCode(origin, form, device, signal) {
  const pairs = form.split('&')
  // SDK field names are literal. Reject encoded aliases of username or password.
  if (pairs.some(pair => !/^[A-Za-z0-9_-]+=/.test(pair))) throw Error('Invalid login form')
  const field = name => {
    const parts = pairs.filter(pair => pair.startsWith(name + '='))
    if (parts.length !== 1) throw Error('Invalid login form')
    return decodeURIComponent(parts[0].slice(name.length + 1).replace(/\+/g, ' '))
  }
  // The original SDK verifier stays in the transport. The view only
  // receives a cancellable action for this particular pending request.
  const email = field('username'), masterPasswordHash = field('password')
  if (!/^[a-z0-9_-]{1,32}@example\.invalid$/.test(email) ||
      !/^[a-zA-Z0-9+/]{43}=$/.test(masterPasswordHash)) throw Error('Invalid test identity')
  // This fixture-only header binds delayed requests to their own attempt.
  const result = await sendRequest(new SdkRequest(origin + '/api/accounts/resend-new-device-otp', {
    method: 'POST', headers: [['content-type', 'application/json'], ['x-test-device', device]],
    body: JSON.stringify({email, masterPasswordHash}), signal,
  }), 'resend')
  if (result.status !== 200 || signal.aborted) throw Error('Device code unavailable')
}

export async function sdkFetch(request) {
  const { url, init } = request
  const form = init.body
  if (!challenges.size || init.method !== 'POST' ||
      url !== testOrigin() + '/identity/connect/token' || typeof form !== 'string' || form.length > 8192 ||
      !/(?:^|&)grant_type=password(?:&|$)/.test(form) || !/(?:^|&)client_id=desktop(?:&|$)/.test(form) ||
      /(?:^|&)(?:twoFactor|newDeviceOtp)/i.test(form)) return sendRequest(request)
  const device = /(?:^|&)deviceIdentifier=([a-f0-9-]{36})(?:&|$)/.exec(form)?.[1]
  const entry = challenges.get(device)
  if (!entry || entry.used || entry.origin !== testOrigin()) return sendRequest(request)
  const active = () => challenges.get(device) === entry && !entry.signal.aborted &&
    !init.signal?.aborted && entry.origin === testOrigin()
  if (!active()) throw Error('Cancelled sign-in')
  entry.used = true
  let response = await sendRequest(request)
  let body = form
  // Only device -> Authenticator can take two steps. The same challenge
  // cannot repeat, and an Authenticator reply always finishes this call.
  for (let step = 0; step < 2; step++) {
    if (response.status !== 400 || response.bytes.length > 4096 || !active()) return response
    let payload
    try { payload = JSON.parse(await response.text()) } catch { return response }
    if (!active() || (step === 1 && !payload?.TwoFactorProviders2)) return response
    const deviceStep = step === 0 && payload?.ErrorModel?.Message === 'new device verification required'
    let open = true, sending = false, sent = false
    const resend = async signal => {
      if (!open || !active() || signal.aborted || sending || sent) throw Error('No pending device code')
      sending = true
      try {
        await resendDeviceCode(entry.origin, form, device, signal)
        if (!open || !active()) throw Error('Expired device login')
        sent = true
      } finally { sending = false }
    }
    let fields
    try { fields = await entry.challenge(payload, deviceStep ? resend : undefined) }
    finally { open = false }
    if (typeof fields !== 'string' || !active() || sending) return response
    if (!deviceStep) {
      if (!/^twoFactorToken=[0-9]{6}&twoFactorProvider=0&twoFactorRemember=0$/.test(fields)) return response
      return sendRequest(new SdkRequest(url, { ...init, body: body + '&' + fields }))
    }
    if (!/^newDeviceOtp=[0-9]{6}$/.test(fields)) return response
    body += '&' + fields
    response = await sendRequest(new SdkRequest(url, { ...init, body }))
  }
  return response
}

async function sendRequest(request, scope = 'sdk') {
  const origin = testOrigin()
  const { url, init } = request
  const permitted = origin && url.startsWith(origin + '/') && (
    scope === 'devices' || (scope === 'resend'
      ? init.method === 'POST' && url === origin + '/api/accounts/resend-new-device-otp'
      : allowed.some(pattern => pattern.test(init.method + ' ' + url.slice(origin.length)))))
  if (!permitted) {
    throw Error('Expected an isolated test endpoint')
  }
  const headers = Object.fromEntries(init.headers ?? [])
  if (Object.keys(headers).some(name => /^(?:host|cookie|proxy-authorization|forwarded)$/i.test(name))) {
    throw Error('Unsupported request header')
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (init.signal?.aborted) throw Error('Cancelled request')
  requests.set(controller, url.slice(origin.length))
  init.signal?.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(abort, 15000)
  try {
    const response = await globalThis.fetch(url, {
      method: init.method, headers, body: init.body, redirect: 'error', signal: controller.signal,
    })
    if (response.redirected || (response.url && response.url !== url)) {
      throw Error('Unexpected test response origin or path')
    }
    // Account revocation must take effect even if the error body never
    // arrives. Keep ordinary SDK error responses available to the SDK.
    if (init.accountRead && (response.status === 401 || response.status === 403)) {
      controller.abort()
      throw Object.assign(Error('Account unavailable'), {status: response.status})
    }
    return new SdkResponse(response, await receive(response), url)
  } finally {
    clearTimeout(timeout)
    init.signal?.removeEventListener('abort', abort)
    requests.delete(controller)
  }
}

export async function readServerConfig(origin, signal) {
  if (!origin || origin !== testOrigin()) throw Error('Unknown test service')
  const response = await sdkFetch(new SdkRequest(origin + '/api/config', { method: 'GET', signal }))
  if (signal.aborted || response.status !== 200 || response.bytes.length > 4096) {
    throw Error('No test server configuration')
  }
  const data = JSON.parse(await response.text())
  // Keep server-supplied service URLs out of the client. The loopback
  // fixture owns just these settings, with no cloud identity or tokens.
  if (!data?.settings || Object.keys(data).length !== 1 || Object.keys(data.settings).length !== 2 ||
      typeof data.settings.disableUserRegistration !== 'boolean' ||
      typeof data.settings.enableEmailVerification !== 'boolean') throw Error('Unknown test server settings')
  return data
}

export async function postRegistrationStart(origin, request, signal) {
  if (!origin || origin !== testOrigin() || typeof request?.email !== 'string' ||
      !/^[a-z0-9_-]{1,32}@example\.invalid$/.test(request.email) || request.name !== null ||
      request.receiveMarketingEmails !== false) throw Error('Expected a synthetic registration')
  const response = await sdkFetch(new SdkRequest(origin + '/identity/accounts/register/send-verification-email', {
    method: 'POST', headers: [['content-type', 'application/json']],
    body: JSON.stringify({ email: request.email, name: request.name, receiveMarketingEmails: false }), signal,
  }))
  if (signal.aborted) throw Error('Cancelled registration')
  if (response.status === 204) return null
  if (response.status !== 200 || response.bytes.length > 256) throw Error('Could not begin registration')
  const ticket = JSON.parse(await response.text())
  if (ticket === null) return null
  if (typeof ticket !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw Error('Unexpected test response')
  return ticket
}

export async function postPasswordHint(origin, request, signal) {
  if (!origin || origin !== testOrigin() || typeof request?.email !== 'string' ||
      !/^[a-z0-9_-]{1,32}@example\.invalid$/.test(request.email)) throw Error('Expected a test address')
  const response = await sdkFetch(new SdkRequest(origin + '/api/accounts/password-hint', {
    method: 'POST', headers: [['content-type', 'application/json']],
    body: JSON.stringify({ email: request.email }), signal,
  }))
  if (response.status !== 200 || signal.aborted) throw Error('Cannot request a hint')
}

// Only this helper constructs authorized requests for device history. Do not
// widen sdkFetch's general allowlist or accept arbitrary device service paths.
export async function deviceRequest(origin, token, operation, id) {
  if (!origin || origin !== testOrigin() || typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) {
    throw Error('Expected an isolated device session')
  }
  let path = '/api/devices'
  const remove = operation === 'deactivate'
  if (operation === 'current' || remove) {
    if (typeof id !== 'string' || !deviceId.test(id)) throw Error('Invalid device identifier')
    path += remove ? '/' + id + '/deactivate' : '/identifier/' + id
  } else if (operation !== 'list' || id !== undefined) throw Error('Invalid device request')
  const result = await sendRequest(new SdkRequest(origin + path, {
    method: remove ? 'POST' : 'GET', accountRead: true, headers: [['authorization', 'Bearer ' + token]],
  }), 'devices')
  if (result.status !== (remove ? 204 : 200) || result.bytes.length > (remove ? 0 : 65536)) {
    throw Error('Unexpected device response')
  }
  if (!remove) return JSON.parse(await result.text())
}

export async function readAccount(origin, path, token) {
  if (!origin || origin !== testOrigin() || !token) throw Error('Missing session')
  const result = await sdkFetch(new SdkRequest(origin + '/api/' + path, {
    method: 'GET', accountRead: true, headers: [['authorization', 'Bearer ' + token]],
  }))
  if (result.status !== 200) {
    const error = new Error('Unable to load test account')
    error.status = result.status
    throw error
  }
  return JSON.parse(await result.text())
}

// The pinned SDK exposes folder create/edit but no delete method.
export async function deleteFolder(origin, id, token) {
  if (!origin || origin !== testOrigin() || !token || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid folder')
  const result = await sdkFetch(new SdkRequest(origin + '/api/folders/' + id, {
    method: 'DELETE', headers: [['authorization', 'Bearer ' + token]],
  }))
  if (!result.ok) throw Error('Could not remove folder')
}

// The client performs collection administration over its API. The separate
// fixture provisioning endpoint never requests an invitation or a paid plan.
export async function writeCollection(origin, token, method, path, payload) {
  if (!origin || origin !== testOrigin() || !token ||
      !/^(?:fixture\/organizations|organizations\/[a-f0-9-]{36}\/collections(?:\/[a-f0-9-]{36})?)$/.test(path)) {
    throw Error('Invalid collection target')
  }
  const response = await sdkFetch(new SdkRequest(origin + '/api/' + path, {
    method, headers: [['authorization', 'Bearer ' + token], ['content-type', 'application/json']],
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }))
  if (!response.ok) throw Error('Unable to change the test organization')
}

export async function postImport(origin, token, path, payload) {
  if (!origin || origin !== testOrigin() || !token ||
      !/^\/ciphers\/(?:import|import-organization\?organizationId=[0-9a-f-]{36})$/.test(path)) {
    throw Error('Invalid import target')
  }
  const body = JSON.stringify(payload)
  if (new TextEncoder().encode(body).length > limit) throw Error('Import request too large')
  const result = await sdkFetch(new SdkRequest(origin + '/api' + path, {
    method: 'POST', headers: [['authorization', 'Bearer ' + token], ['content-type', 'application/json']], body,
  }))
  if (result.status !== 200) throw Error('Unable to confirm import')
}
