import assert from 'node:assert/strict'

// Watch the deadline attached to the real AOT promise. Nothing polls the
// view or waits a fixed amount of time for an SDK operation to finish.
export function authenticatorTest() {
  let alarm, waiting, device, attempts = 0, replies = 0, unsupported = false
  const field = 'Authenticator code'
  const action = 'Continue sign in'
  return {
    start(expire) {
      if (!waiting || alarm) throw Error('Unexpected Authenticator prompt')
      alarm = expire
      waiting.resolve()
      return alarm
    },
    stop(handle) {
      if (!alarm || handle !== alarm) return false
      alarm = undefined
      return true
    },
    inspect(body, headers, check) {
      const form = new URLSearchParams(body)
      check(form.get('grant_type') === 'password' && form.get('client_id') === 'desktop' &&
        !headers.has('authorization') && !headers.has('cookie'))
      const current = form.get('deviceIdentifier')
      check(/^[0-9a-f-]{36}$/.test(current))
      if (!form.has('twoFactorToken')) {
        attempts++
        check(!form.has('twoFactorProvider') && !form.has('twoFactorRemember') && current !== device)
        device = current
        if (unsupported) {
          unsupported = false
          return Response.json({error:'invalid_grant', error_description:'Two factor required.',
            TwoFactorProviders:['0','1'], TwoFactorProviders2:{0:null, 1:{}}}, {status:400})
        }
      } else {
        replies++
        check(current === device && form.get('twoFactorProvider') === '0' && form.get('twoFactorRemember') === '0' &&
          form.getAll('twoFactorToken').length === 1 && /^[0-9]{6}$/.test(form.get('twoFactorToken')))
      }
    },
    async exercise({ activate, all, client, vault, close, locked, find, count, click, enter,
      password, alias, finishPath, deadlines, layout }) {
      const idle = async () => { await vault.settled(); await client.applied() }
      const verifyClosed = () => {
        locked()
        assert.ok(!alarm && !find('password', field) && !find('button', action))
        assert.equal(count('GET /api/accounts/profile'), 0)
        assert.equal(count('GET /api/sync'), 0)
        assert.equal(count('POST ' + finishPath), 1)
        assert.equal(find('entry', 'Profile alias').props.text, alias)
      }
      const challenge = async (button = 'Sign in') => {
        if (button === 'Sign in') await enter('Test password', password, 'password')
        waiting = Promise.withResolvers()
        activate('button', button, 'activate', {})
        await Promise.race([waiting.promise, vault.settled().then(() => {
          throw Error('SDK stopped before the Authenticator challenge')
        })])
        waiting = undefined
        await client.applied()
        assert.ok(vault.busy() && !vault.registration && !vault.profile && !deadlines.size)
        assert.equal(vault.screen(), 'authenticator')
        layout.check('2fa', 'Verify your identity')
        assert.equal(vault.signupState(), 'disabled')
        assert.equal(vault.initialAlias(), alias)
        assert.equal(find('button', action).props.enabled, false)
        assert.equal(all('password').length, 1)
        assert.ok(!find('password', field).props.text && !find('button', 'Sync now'))
        assert.ok(!find('button', 'Switch account') && !vault.items().length)
        return alarm
      }
      const type = async text => {
        activate('password', field, 'input', {text})
        await client.applied()
      }

      const stale = await challenge('Register and sign in')
      if (process.argv.includes('--close-after-submit')) {
        await type('246810')
        activate('password', field, 'activate', {})
        // The UI has handed the code to the caller. Teardown may run
        // between the asynchronous prompt and the transport continuation.
        queueMicrotask(close)
        await vault.settled()
        assert.equal(replies, 0, 'A code was sent after the application closed')
        assert.ok(!vault.profile && !alarm && !deadlines.size && !vault.busy())
        assert.equal(count('GET /api/accounts/profile'), 0)
        assert.equal(count('GET /api/sync'), 0)
        console.log('PASS close after submission prevents starting another HTTP request')
        return
      }
      for (const invalid of ['12345', '1234567', '12 3456', '123  456', '１２３４５６', 'abc123']) {
        await type(invalid)
        assert.equal(find('button', action).props.enabled, false)
      }
      assert.equal(attempts, 1)
      assert.equal(replies, 0)
      await click('Back to sign in')
      verifyClosed()
      assert.ok(vault.alert().includes('cancelled'))
      // A rejected password or a mixed provider response cannot open this gate.
      for (const secret of ['wrong', password]) {
        unsupported = secret === password
        await enter('Test password', secret, 'password')
        await click('Sign in')
        assert.ok(!unsupported && vault.alert().startsWith('Sign-in failed'))
        verifyClosed()
      }
      const expire = await challenge()
      stale()
      assert.equal(alarm, expire)
      await type('246810')
      expire()
      await idle()
      verifyClosed()
      assert.equal(replies, 0)
      console.log('PASS Authenticator cancel, rejected password, mixed providers, stale timer and timeout')

      await challenge()
      await type('000000')
      await click(action)
      verifyClosed()
      assert.ok(vault.alert().startsWith('Could not finish two-step login'))
      assert.equal(replies, 1)
      await challenge()
      await type('246 810')
      const codeField = find('password', field)
      const enterKey = codeField.events.get('activate')
      enterKey({})
      enterKey({})
      await idle()
      assert.ok(codeField.disposed && !alarm && vault.profile && find('button', 'Sync now'))
      assert.equal(count('GET /api/accounts/profile'), 1)
      assert.equal(count('GET /api/sync'), 1)
      assert.equal(count('POST ' + finishPath), 1)
      assert.equal(replies, 2)
      assert.equal(deadlines.size, 1)
      console.log('PASS single retry, wrong code denied, grouped digits, SDK unlock and sync after Enter')

      await click('Lock vault')
      locked()
      assert.equal(vault.alias(), alias)
      await challenge()
      await type('246810')
      vault.escape()
      await idle()
      locked()
      assert.ok(!alarm && !find('entry', 'Profile alias'))
      const lockedPrompt = await challenge()
      await type('246810')
      vault.recent.set(['other-test'])
      await client.applied()
      await click('Switch account')
      assert.ok(!alarm && !all('password').length && find('button', 'Switch to other-test'))
      await click('Cancel')
      lockedPrompt()
      await idle()
      locked()
      assert.ok(vault.alias() === alias && !find('entry', 'Profile alias') && !vault.switchMenu())
      assert.equal(find('button', 'Sign in').props.enabled, false)
      assert.equal(replies, 2)
      vault.recent.set([])
      await client.applied()
      console.log('PASS cancelling the switcher after a locked challenge retains the bound alias only')
      const late = await challenge()
      await type('246810')
      close()
      late()
      await vault.settled()
      assert.ok(!vault.profile && !alarm && !deadlines.size && !vault.busy())
      assert.equal(replies, 2)
      assert.equal(count('GET /api/sync'), 1)
      console.log('PASS lock requires a fresh challenge, Escape and window close discard pending input')
    },
  }
}
