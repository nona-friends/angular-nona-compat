import {Element} from 'nona:gui'

let missing = 0
for (const kind of ['column', 'entry']) {
  const node = new Element(kind,kind === 'column' ? {pointerEvents:true} : {})
  const off = node.on('pointerdown', () => {})
  if (typeof off !== 'function' || !off() || off()) throw Error('Pointer control failed')
  console.log('CONTROL ' + kind + ' pointerdown registered and removed')
  for (const event of ['dragover','drop']) {
    try {
      const remove = node.on(event, () => {})
      remove()
      console.log('REGISTERED ' + kind + ' ' + event)
    } catch (error) {
      if (!(error instanceof TypeError) || error.message !== 'Expected a GUI element event and listener') throw error
      console.log('UNSUPPORTED ' + kind + ' ' + event + ' ' + error.message)
      missing++
    }
  }
  node.dispose()
}
if (missing) throw Error('No native dragover/drop registration for ' + missing + ' cases')
console.log('Registration only. Event delivery still requires native drag input.')
