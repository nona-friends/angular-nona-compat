import { init, ManagedSettingsClient, PasswordManagerClient } from './package/index.js'
import * as fallback from './package/bitwarden_wasm_internal_bg.wasm.js'

if (typeof document !== 'undefined' || typeof window !== 'undefined') throw Error('Unexpected browser')
console.log('SDK fallback loaded')
init(fallback)
console.log('SDK initialized')
const profile = new ManagedSettingsClient()
try {
  console.log('SDK settings constructed')
  if (profile.get('synthetic') !== undefined) throw Error('Unexpected profile')
  const client = new PasswordManagerClient({}, undefined, profile)
  console.log('SDK client constructed')
  try {
    const fixture = 'Профиль ' + client.version()
    if (client.echo(fixture) !== fixture) throw Error('SDK echo failed')
    const old = fallback.memory.buffer
    fallback.memory.grow(1)
    if (old === fallback.memory.buffer || client.echo(fixture + '!') !== fixture + '!') {
      throw Error('SDK failed after replacing its memory buffer')
    }
    console.log('SDK views refreshed after growth')
    const generator = client.generator()
    try {
      const result = generator.password({
        length: 20, lowercase: true, uppercase: true, numbers: true, special: true,
        avoidAmbiguous: true, minLowercase: 1, minUppercase: 1, minNumber: 1, minSpecial: 1,
      })
      if (result.length !== 20 || /[IOl01]/.test(result)) throw Error('Generator contract failed')
      console.log('SDK generator returned a valid length')
    } finally {
      generator.free()
    }
  } finally {
    client.free()
  }
} finally {
  profile.free()
}
console.log('SDK closed')
