import assert from 'node:assert/strict'

// Never retain credentials, payloads or request URLs. The login identifier and
// the server-issued row id are distinct, even on the isolated fixture.
export function sessionTest() {
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
  const requests = []
  let identifier, removeId, next
  const replaceOnce = (route, handle) => {
    assert.ok(!next)
    next = {route, handle}
  }
  const expect = (...routes) => {
    assert.ok(!next, 'Expected the device response override to be consumed')
    assert.deepEqual(requests.splice(0), routes)
  }
  return {
    login(id, check) {
      check(typeof id === 'string' && uuid.test(id) && id !== identifier)
      identifier = id
    },
    async request(url, init, headers, body, check) {
      const {pathname, search, hash} = new URL(url)
      check(!!identifier && !search && !hash && !body && init.signal && !init.signal.aborted &&
        /^Bearer [A-Za-z0-9_-]{43}$/.test(headers.get('authorization') ?? '') &&
        [...headers.keys()].every(name => name === 'authorization'))
      let route
      if (init.method === 'GET' && pathname === '/api/devices') route = 'list'
      else if (init.method === 'GET' && pathname === '/api/devices/identifier/' + identifier) route = 'current'
      else {
        check(init.method === 'POST' && !!removeId && pathname === '/api/devices/' + removeId + '/deactivate')
        route = 'remove'
      }
      requests.push(route)
      const original = async () => {
        const result = await fetch(url, init)
        check(result.status === (route === 'remove' ? 204 : 200))
        return result
      }
      if (next?.route !== route) return original()
      const {handle} = next
      next = undefined
      return handle(original, init.signal)
    },
    async exercise({vault, client, all, find, click, activate, enter, select, signIn, password, locked}) {
      const currentLabel = () => all('text').some(node => node.props.text.includes('Current session'))
      const remove = 'Remove device 2'
      const confirm = 'Remove from history'
      const refresh = 'Refresh devices'
      const cleared = () => {
        assert.equal(vault.devices().length, 0)
        assert.ok(!currentLabel() && !find('button', remove) && !find('button', confirm))
      }
      const loaded = size => {
        const rows = vault.devices()
        assert.ok(vault.screen() === 'devices' && !vault.busy() && currentLabel())
        assert.equal(rows.length, size)
        assert.equal(all('text').filter(node => node.props.text === 'Desktop - Linux').length, size)
        assert.ok(all('text').some(node => node.props.text.startsWith('First login')))
        assert.ok(rows.every((row, i) => uuid.test(row.id) && uuid.test(row.identifier) &&
          row.id !== row.identifier && row.isCurrentDevice === (i === 0)))
        assert.ok(rows[0].identifier === identifier && !find('button', 'Remove device 1'))
        assert.ok(find('button', refresh) && find('button', 'Close') && !find('button', confirm))
        const action = find('button', remove)
        assert.equal(!!action, size === 2)
        if (action) {
          const row = action.parent
          assert.equal(row.kind, 'row')
          assert.equal(row.props.width, 'fill')
          assert.equal(row.children.length, 2)
          assert.equal(row.children[0].kind, 'column')
          assert.equal(row.children[0].props.width, 'fill')
          assert.ok(row.children[1] === action && action.props.width > 0)
        }
      }
      const load = async (label, size) => {
        await click(label)
        expect('list', 'current')
        loaded(size)
      }
      expect()
      cleared()
      await load('Devices', 1)
      const initial = vault.devices()[0]
      await click('Close')
      cleared()
      assert.equal(vault.screen(), 'list')
      expect()
      await load('Devices', 1)
      await click('Lock vault')
      locked()
      cleared()
      await signIn(password)
      expect()
      await click('Settings')
      await click('General')
      await select('Language', 'ru - русский')
      await click('Save settings')
      await click('Устройства')
      expect('list', 'current')
      assert.ok(find('button', 'Удалить устройство 2') && find('button', 'Обновить устройства'))
      for (const caption of ['Компьютер - Linux', 'Текущая сессия', 'Первый вход', 'Недавняя активность']) {
        assert.ok(all('text').some(node => node.props.text.startsWith(caption)), caption)
      }
      await click('Закрыть')
      await click('Настройки')
      await enter('Поиск в настройках', 'Язык')
      await click('Выбор языка')
      await select('Язык', 'По умолчанию')
      await click('Сохранить настройки')
      console.log('PASS original compact device list in Russian and return to English')
      replaceOnce('list', async original => {
        const result = await (await original()).json()
        result.data.reverse()
        return Response.json(result)
      })
      await load('Devices', 2)
      const [current, previous] = vault.devices()
      assert.ok(previous.id === initial.id && previous.identifier === initial.identifier &&
        current.id !== previous.id && current.identifier !== previous.identifier)
      removeId = previous.id
      await click(remove)
      assert.ok(find('button', confirm))
      await click('Cancel')
      expect()
      loaded(2)
      await click(remove)
      replaceOnce('remove', () => Response.json({}, {status: 503}))
      await click(confirm)
      expect('remove')
      cleared()
      assert.equal(vault.screen(), 'devices')
      await load(refresh, 2)
      await click(remove)
      await click(confirm)
      expect('remove', 'list', 'current')
      removeId = undefined
      loaded(1)
      assert.ok(vault.devices()[0].id === current.id)
      console.log('PASS device history loads on demand, clears on close and lock, removes only a confirmed past session')

      for (const [route, damage] of [
        ['list', result => { result.data[0].userId = crypto.randomUUID() }],
        ['list', result => { result.data.push({...result.data[0]}) }],
        ['list', result => { result.data[0].lastActivityDate = '2025-02-30T00:00:00.000Z' }],
        ['list', result => { result.data[0].isTrusted = true }],
        ['list', result => { result.data[0].devicePendingAuthRequest = {id: crypto.randomUUID()} }],
        ['list', result => { result.continuationToken = 'unsupported' }],
        ['current', result => { result.id = crypto.randomUUID() }],
        ['current', result => { result.identifier = crypto.randomUUID() }],
      ]) {
        let changed = false
        replaceOnce(route, async original => {
          const result = await (await original()).json()
          damage(result)
          changed = true
          return Response.json(result)
        })
        await click(refresh)
        assert.ok(changed && vault.screen() === 'devices')
        // A malformed list can be rejected before looking up the current id.
        if (route === 'list' && requests.length === 1) expect('list')
        else expect('list', 'current')
        cleared()
        await load(refresh, 1)
      }
      console.log('PASS cross-account, duplicate and mismatched device rows clear the view until manual refresh')

      // The transport has already received a valid reply. Deliver it despite
      // cancellation to exercise the stale-result guard without using sleeps.
      const ready = Promise.withResolvers()
      const resume = Promise.withResolvers()
      let aborted = false
      replaceOnce('current', async (original, signal) => {
        const data = await (await original()).json()
        signal.addEventListener('abort', () => { aborted = true }, {once: true})
        ready.resolve()
        await resume.promise
        return Response.json(data)
      })
      activate('button', refresh, 'activate', {})
      try {
        await Promise.race([ready.promise, vault.settled().then(() => {
          throw Error('Missing device request before lock')
        })])
        await client.applied()
        assert.ok(vault.busy())
        activate('button', 'Lock vault', 'activate', {})
        await client.applied()
        assert.ok(aborted && !vault.profile)
        cleared()
      } finally {
        resume.resolve()
      }
      await vault.settled()
      await client.applied()
      expect('list', 'current')
      locked()
      cleared()
      await signIn(password)
      expect()
      await load('Devices', 2)
      replaceOnce('list', () => Response.json({}, {status: 401}))
      await click(refresh)
      expect('list')
      locked()
      cleared()
      console.log('PASS lock cancels a pending device lookup, ignores the late reply and enforces HTTP 401')
    },
  }
}
