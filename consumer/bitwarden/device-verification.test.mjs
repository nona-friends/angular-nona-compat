import assert from 'node:assert/strict'

// Drive the actual prompt deadline. The transport sees only the fixture's
// synthetic inputs. Never retain a request, a password hash or an entered code.
export function deviceVerificationTest() {
  const chained = process.argv.includes('--authenticator')
  const switchChallenge = chained && process.argv.includes('--switch-challenge')
  const field = 'Verification code'
  const submit = 'Continue logging in'
  const resend = 'Resend code'
  let alarm, waiting, expected, device, matchesUser, intercept
  let attempts = 0, replies = 0, factors = 0, resends = 0

  return {
    start(expire) {
      if (!waiting || alarm) throw Error('Unexpected verification prompt')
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
      const current = form.get('deviceIdentifier')
      check(!headers.has('authorization') && !headers.has('cookie') &&
        form.get('grant_type') === 'password' && form.get('client_id') === 'desktop' &&
        matchesUser(form.get('username')) && !!form.get('password') &&
        /^[0-9a-f-]{36}$/.test(current) && new Set(form.keys()).size === form.size)
      const factor = expected === 'factor'
      if (factor) {
        check(chained && form.get('twoFactorToken') === '246810' &&
          form.get('twoFactorProvider') === '0' && form.get('twoFactorRemember') === '0')
      } else {
        check(![...form.keys()].some(key => /^twoFactor/i.test(key)))
      }
      if (expected === 'mixed') {
        check(!form.has('newDeviceOtp') && current !== device)
        expected = undefined
        return Response.json({error:'invalid_grant', DeviceVerified:false,
          ErrorModel:{Message:'new device verification required'}, TwoFactorProviders2:{0:null}}, {status:400})
      }
      if (expected === 'initial') {
        check(!form.has('newDeviceOtp') && current !== device)
        device = current
        attempts++
      } else {
        check(!!expected && current === device && form.get('newDeviceOtp') ===
          (expected === 'wrong' ? '000000' : expected === 'replacement' ? '147258' : '369258'))
        if (factor) factors++
        else replies++
      }
      expected = undefined
    },
    inspectResend(body, headers, check, init) {
      let data
      try { data = JSON.parse(body) } catch { check(false) }
      check(init.method === 'POST' && !headers.has('authorization') && !headers.has('cookie') &&
        headers.get('content-type')?.startsWith('application/json') && headers.get('x-test-device') === device &&
        !init.signal?.aborted &&
        data && Object.keys(data).length === 2 && matchesUser(data.email) &&
        typeof data.masterPasswordHash === 'string' && data.masterPasswordHash.length > 0)
      resends++
      const handle = intercept
      intercept = undefined
      return handle?.(init.signal)
    },
    async exercise({ activate, all, client, vault, close, locked, find, count, click, enter,
      password, alias, finishPath, deadlines, layout }) {
      matchesUser = email => email === alias + '@example.invalid'
      const press = label => activate('button', label, 'activate', {})
      const idle = async () => { await vault.settled(); await client.applied() }
      const type = async (text, name = field) => {
        activate('password', name, 'input', {text})
        await client.applied()
      }
      const noSession = () => {
        assert.ok(!vault.profile && !deadlines.size && !vault.items().length && !vault.registration)
        assert.equal(count('GET /api/accounts/profile'), 0)
        assert.equal(count('GET /api/sync'), 0)
        assert.equal(count('POST ' + finishPath), 1)
      }
      const signedOut = () => {
        noSession()
        locked()
        assert.ok(!alarm && !vault.busy() && !find('password', field) && !find('button', resend))
      }
      const prompt = async (button, factor = false) => {
        if (button === 'Sign in') {
          if (!find('entry', 'Profile alias').props.text) await enter('Profile alias', alias)
          await enter('Test password', password, 'password')
        }
        expected = factor ? 'original' : 'initial'
        waiting = Promise.withResolvers()
        press(button)
        await Promise.race([waiting.promise, vault.settled().then(() => {
          throw Error('SDK stopped before the expected verification prompt')
        })])
        waiting = undefined
        await client.applied()
        noSession()
        assert.ok(!expected && alarm && vault.busy())
        assert.equal(!!find('button', 'Switch account'), switchChallenge)
        assert.equal(vault.screen(), factor ? 'authenticator' : 'device')
        layout.check(factor ? '2fa' : 'device-verification', 'Verify your identity')
        assert.equal(all('password').length, 1)
        assert.ok(!find('password', factor ? 'Authenticator code' : field).props.text)
        assert.equal(find('button', factor ? 'Continue sign in' : submit).props.enabled, false)
        if (factor) assert.ok(!find('button', resend))
        else assert.ok(!vault.deviceSent() && find('button', resend).props.enabled !== false)
        return alarm
      }

      const first = await prompt('Register and sign in')
      if (process.argv.includes('--close-after-submit')) {
        await type('369258')
        press(submit)
        queueMicrotask(close)
        await vault.settled()
        noSession()
        assert.ok(!alarm && !vault.busy() && attempts === 1 && !replies && !factors && !resends)
        console.log('PASS device verification close after submit prevents a second request')
        return
      }

      if (chained) {
        const destination = 'Switch to switch-fixture'
        const rememberPrompt = (name, action, expire) => {
          const control = find('password', name)
          const buttons = [find('button', action)]
          if (name === field) buttons.push(find('button', resend))
          const input = control.events.get('input')
          const enterKey = control.events.get('activate')
          const clicks = buttons.map(button => button.events.get('activate'))
          return () => {
            assert.ok([control, ...buttons].every(node => node.disposed && !node.events.size))
            assert.ok(!control.props.text)
            // Replay callbacks already queued before disposal, including the
            // deadline. They must not target the next challenge or profile.
            expire()
            input({text: '000000'})
            enterKey({})
            for (const callback of clicks) callback({})
          }
        }
        const openMenu = () => {
          const login = vault.connecting.signal
          assert.ok(!login.aborted)
          press('Switch account')
          assert.ok(login.aborted && vault.busy() && !alarm && !vault.answer && !vault.resendAction)
          assert.ok(!vault.deviceSending() && !vault.deviceSent() && !vault.resendRequest)
          // A queued selection must not bypass the SDK teardown.
          const menu = vault.switchMenu()
          vault.switchProfile('switch-fixture')
          vault.forgetProfile('switch-fixture')
          vault.escape()
          assert.ok(menu && vault.switchMenu() === menu && vault.server() === 'login' && !vault.alias() &&
            vault.recent().length === 1 && vault.recent()[0] === 'switch-fixture')
          noSession()
        }
        const checkMenu = () => {
          noSession()
          assert.ok(vault.switchMenu() && !vault.busy() && !vault.connecting && !alarm && !all('password').length)
          assert.ok(!vault.deviceSent() && !vault.deviceSending() && !find('button', 'Switch account'))
          for (const label of [destination, 'Cancel']) assert.ok(find('button', label).props.enabled !== false)
        }
        // Simulate a fetch that completes successfully despite cancellation.
        const started = Promise.withResolvers()
        const late = Promise.withResolvers()
        let aborted = false
        intercept = signal => {
          signal.addEventListener('abort', () => { aborted = true }, { once: true })
          started.resolve()
          return late.promise
        }
        await type('369258')
        assert.ok(find('button', submit).props.enabled !== false)
        const staleDevice = switchChallenge && rememberPrompt(field, submit, first)
        press(resend)
        const pending = vault.resendSettled()
        try {
          await Promise.race([started.promise, pending.then(() => {
            throw Error('Resend ended before reaching the transport')
          })])
          await client.applied()
          assert.equal(find('button', resend).props.enabled, false)
          assert.equal(find('button', submit).props.enabled, false)
          if (switchChallenge) {
            openMenu()
            assert.ok(aborted)
          } else vault.escape()
          await client.applied()
          if (switchChallenge) {
            staleDevice()
            if (vault.busy()) {
              const choice = find('button', destination)
              assert.ok(!choice || choice.props.enabled === false)
            }
          }
        } finally {
          late.resolve(Response.json({}))
        }
        await pending
        await idle()
        if (switchChallenge) {
          checkMenu()
          assert.ok(attempts === 1 && !replies && !factors && resends === 1)
          assert.equal(count('POST /identity/connect/token'), 1)
          await click('Cancel')
          signedOut()
          layout.check('login', 'Log in to Bitwarden', null, true)
          assert.ok(!vault.switchMenu() && all('password').length === 1)
          assert.equal(find('entry', 'Profile alias').props.text, alias)
          assert.equal(find('button', 'Sign in').props.enabled, false)

          const second = await prompt('Sign in')
          staleDevice()
          await client.applied()
          assert.ok(alarm === second && !find('password', field).props.text && !vault.deviceSending())
          assert.equal(resends, 1)
          await type('369258')
          const staleRetry = rememberPrompt(field, submit, second)
          const factor = await prompt(submit, true)
          staleRetry()
          await client.applied()
          assert.ok(alarm === factor && !find('password', 'Authenticator code').props.text)
          await type('246810', 'Authenticator code')
          assert.ok(find('button', 'Continue sign in').props.enabled !== false)
          const staleFactor = rememberPrompt('Authenticator code', 'Continue sign in', factor)
          openMenu()
          await idle()
          checkMenu()
          staleFactor()
          await client.applied()
          checkMenu()
          await click(destination)
          noSession()
          assert.ok(!vault.switchMenu() && !vault.server() && vault.alias() === 'switch-fixture')
          assert.ok(!find('password', 'Test password').props.text && !find('button', 'Sign in'))
          assert.equal(find('button', 'Unlock').props.enabled, false)
          const localField = find('password', 'Test password')
          await enter('Test password', 'ONLY_SYNTHETIC_local_switch', 'password')
          await click('Unlock')
          staleDevice()
          staleRetry()
          staleFactor()
          await idle()
          assert.ok(vault.screen() === 'list' && vault.profile?.alias === 'switch-fixture' && !vault.server())
          assert.ok(localField.disposed && !localField.events.size && !localField.props.text)
          assert.ok(!all('password').length && !find('button', 'Sync now') && find('button', 'Lock vault'))
          assert.ok(!alarm && !deadlines.size && !vault.busy() && !vault.switchMenu() && !expected)
          assert.ok(attempts === 2 && replies === 1 && !factors && resends === 1)
          assert.equal(count('POST /identity/connect/token'), 3)
          assert.equal(count('POST ' + finishPath), 1)
          assert.equal(count('GET /api/accounts/profile'), 0)
          assert.equal(count('GET /api/sync'), 0)
          console.log('PASS switch account cancels device resend and Authenticator before offline unlock')
          return
        }
        signedOut()
        assert.ok(aborted && !vault.deviceSent() && vault.alert().includes('cancelled'))

        const expire = await prompt('Sign in')
        first()
        assert.ok(alarm === expire)
        expire()
        await idle()
        noSession()
        assert.ok(!alarm && !all('password').length && !vault.busy())
        layout.check('authentication-timeout', 'Authentication timeout')
        press('Return to sign in')
        await idle()
        signedOut()
        assert.ok(!replies && !factors && resends === 1)
        console.log('PASS cancelled resend, late response, stale timer and device verification timeout')

        await prompt('Sign in')
        await type('369258')
        await prompt(submit, true)
        assert.ok(replies === 1 && !factors)
        await type('246810', 'Authenticator code')
        expected = 'factor'
        press('Continue sign in')
      } else {
        for (const invalid of ['12345', '1234567', '１２３４５６', '12 3456', 'abcdef']) {
          await type(invalid)
          assert.equal(find('button', submit).props.enabled, false)
        }
        press('Back')
        await idle()
        signedOut()
        assert.ok(vault.alert().startsWith('Account created.') && vault.alert().includes('cancelled') && !replies)

        await enter('Test password', password, 'password')
        expected = 'mixed'
        press('Sign in')
        await idle()
        signedOut()
        assert.ok(!expected && !replies && !resends && vault.alert().startsWith('Sign-in failed'))
        console.log('PASS malformed mixed challenge rejected without a prompt')

        await prompt('Sign in')
        await type('000000')
        expected = 'wrong'
        press(submit)
        await idle()
        signedOut()
        assert.ok(vault.alert().toLowerCase().includes('verification code') && replies === 1)

        const deadline = await prompt('Sign in')
        intercept = () => Response.json({}, {status: 503})
        press(resend)
        await vault.resendSettled()
        await client.applied()
        assert.ok(!vault.deviceSent() && vault.alert().toLowerCase().includes('resend') && resends === 1)
        await type('369258')
        press(resend)
        await vault.resendSettled()
        await client.applied()
        noSession()
        assert.ok(vault.deviceSent() && vault.busy() && alarm === deadline && resends === 2)
        assert.equal(find('button', resend).props.enabled, false)
        assert.ok(!find('password', field).props.text)
        assert.equal(find('button', submit).props.enabled, false)
        vault.resendDeviceCode()
        await vault.resendSettled()
        assert.equal(resends, 2)
        console.log('PASS device verification Back, wrong code, rejected resend and real anonymous resend')

        await type('147258')
        expected = 'replacement'
        activate('password', field, 'activate', {})
      }
      await idle()
      assert.ok(!expected && !alarm && !vault.busy() && vault.profile && find('button', 'Sync now'))
      assert.ok(!find('password', field) && !find('password', 'Authenticator code'))
      assert.equal(attempts, 3)
      assert.equal(replies, chained ? 1 : 2)
      assert.equal(factors, chained ? 1 : 0)
      assert.equal(count('GET /api/accounts/profile'), 1)
      assert.equal(count('GET /api/sync'), 1)
      assert.equal(count('POST ' + finishPath), 1)
      assert.equal(deadlines.size, 1)
      console.log(chained ? 'PASS device then Authenticator on the same SDK login before sync' :
        'PASS replacement device code unlocks the SDK and syncs once')
    },
  }
}
