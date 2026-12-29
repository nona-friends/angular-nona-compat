import assert from 'node:assert/strict'

// Drive the app's own one-shot callbacks separately from its inactivity timer.
// Requests go through the same AOT component, SDK and loopback HTTP service.
export async function exerciseBackgroundSync({vault, client, fiveMinutes, click, enter, activate,
  item, count, find, locked, signIn, password, onRevision}) {
  const revisions = () => count('GET /api/accounts/revision-date')
  const snapshots = () => count('GET /api/sync')
  const note = 'Revision note'
  const fire = () => {
    const handle = vault.syncTimer
    const callback = fiveMinutes.get(handle)
    assert.equal(typeof callback, 'function')
    assert.notEqual(handle, vault.timeout)
    fiveMinutes.delete(handle)
    callback()
    assert.equal(vault.syncTimer, undefined)
    return callback
  }
  const settle = async () => {
    await vault.settled()
    await client.applied()
  }
  const tick = async () => {
    const stale = fire()
    stale()
    await settle()
  }
  const latest = vault.items()
  const lockTimer = vault.timeout
  assert.ok(fiveMinutes.has(lockTimer))
  await tick()
  // Record a server revision before the first snapshot. Never compare server
  // timestamps to a local clock or advance a revision on an unchanged poll.
  assert.equal(revisions(), 2)
  assert.equal(snapshots(), 1)
  assert.ok(vault.items() === latest && vault.timeout === lockTimer && fiveMinutes.size === 2)

  for (const value of ['not a revision', {error: 'unexpected'}, 0, 0.5, null]) {
    onRevision(() => Response.json(value))
    await tick()
    assert.ok(vault.syncWarning() && vault.items() === latest && vault.timeout === lockTimer)
    assert.equal(snapshots(), 1)
  }
  await tick()
  assert.ok(!vault.syncWarning() && vault.timeout === lockTimer)
  await click('Sync now')
  assert.equal(snapshots(), 2)
  await click('New item')
  await click('Secure note')
  await enter('Name', note)
  const prior = revisions()
  await tick()
  assert.equal(revisions(), prior)
  assert.ok(find('entry', 'Name').props.text === note)
  await click('Save')
  const id = item(note).id
  const afterWrite = snapshots()
  assert.equal(afterWrite, 3)
  await enter('Search vault', 'Revision')
  const search = find('entry', 'Search vault')

  // Model a concurrent action on the isolated fixture, without handing a
  // credential to a second process or exposing a control endpoint.
  const remoteChange = async (url, init, action) => {
    assert.ok(/^[0-9a-f-]{36}$/.test(id))
    const endpoint = new URL('/api/ciphers/' + id + '/' + action, url)
    const result = await fetch(endpoint, { ...init, method: 'PUT' })
    assert.equal(result.status, 200)
    await result.arrayBuffer()
    return fetch(url, init)
  }
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  onRevision(async (url, init) => {
    const response = await remoteChange(url, init, 'delete')
    started.resolve()
    await resume.promise
    return response
  })
  fire()
  await Promise.race([started.promise, vault.settled().then(() => { throw Error('Missed revision request') })])
  assert.ok(!vault.busy())
  activate('button', note, 'activate', {})
  await client.applied()
  resume.resolve()
  await settle()
  assert.equal(vault.screen(), 'edit')
  assert.ok(find('entry', 'Name').props.text === note)
  assert.equal(snapshots(), afterWrite)
  await click('Cancel')
  const sameSearch = find('entry', 'Search vault')
  assert.ok(sameSearch && sameSearch !== search)
  const before = vault.timeout
  await tick()
  assert.ok(item(note).deleted && vault.results().length === 0)
  assert.equal(snapshots(), afterWrite + 1)
  assert.ok(vault.timeout === before && sameSearch === find('entry', 'Search vault'))
  assert.ok(sameSearch.props.text === 'Revision')
  onRevision((url, init) => remoteChange(url, init, 'restore'))
  await tick()
  assert.ok(!item(note).deleted && vault.results().length === 1)
  assert.equal(snapshots(), afterWrite + 2)
  assert.ok(vault.timeout === before && fiveMinutes.size === 2)
  console.log('PASS revision checks, remote trash and restore, unchanged search, edit deferral and inactivity timer')

  await click('New item')
  await click('Secure note')
  await enter('Name', 'Revision second')
  await click('Save')
  const prefs = vault.prefs()
  vault.prefs.set({...prefs, pageSize: 1})
  await client.applied()
  await click('Next')
  assert.equal(vault.currentPage(), 1)
  const priorSnapshot = snapshots()
  // A change one millisecond beyond the last stored server revision can
  // already be in the past on the local clock. Refresh conservatively.
  onRevision(async (url, init) => {
    const current = await (await fetch(url, init)).json()
    return Response.json(current + 1)
  })
  await tick()
  assert.equal(snapshots(), priorSnapshot + 1)
  assert.ok(vault.currentPage() === 1 && !vault.folderId())
  vault.prefs.set(prefs)
  await tick()
  assert.equal(snapshots(), priorSnapshot + 1)
  console.log('PASS server revision independent of client clock and retained second page')

  const stale = fiveMinutes.get(vault.syncTimer)
  const inFlight = Promise.withResolvers()
  let aborted = false
  onRevision((url, init) => {
    inFlight.resolve()
    return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => {
      aborted = true
      reject(Error('Cancelled revision request'))
    }, {once: true}))
  })
  fire()
  await Promise.race([inFlight.promise, vault.settled().then(() => { throw Error('Missing request before lock') })])
  await click('Lock vault')
  locked()
  assert.ok(aborted && !fiveMinutes.size && !vault.syncTimer)
  const beforeLogin = revisions()
  await signIn(password)
  const afterLogin = revisions()
  assert.equal(afterLogin, beforeLogin + 1)
  stale()
  await settle()
  assert.ok(revisions() === afterLogin && fiveMinutes.size === 2 && item(note))
  const denied = new Response(new ReadableStream({
    start(controller) { controller.error(Error('Interrupted error body')) }
  }), {status: 403})
  for (const result of [Response.json(-1), denied, Response.json({}, {status: 401})]) {
    const beforeRevocation = snapshots()
    onRevision(() => result)
    await tick()
    locked()
    assert.equal(snapshots(), beforeRevocation)
    assert.equal(fiveMinutes.size, 0)
    if (result.status !== 401) await signIn(password)
  }
  console.log('PASS cancelled in-flight check, stale callbacks, account deletion, HTTP 401, interrupted 403 and timer disposal')
}
