import { mkdir, writeFile } from 'node:fs/promises'

// Keep the exact standalone AOT output between the test window and its
// checks. This file runs only during the build. The generated probe uses
// the same test GUI under Node and Nona, without a VM or a desktop session.
export async function prepareCommands(submitBundle) {
  const code = `import assert from 'node:assert/strict';
import {createTestGui} from '../../test-gui.mjs';
const port = createTestGui();
const testGui = port.gui;

${submitBundle}

globalThis.ready.then(async app => {
  assert.equal(typeof document, 'undefined');
  assert.equal(typeof window, 'undefined');
  const field = port.all('entry')[0];
  const key = 117;
  let clicks = 0;
  for (let index = 0; index < 100; index++) {
    const off = app.addShortcut(key, 4, () => { clicks++; });
    const retired = field.owner.shortcuts.get('117/4');
    port.shortcut(key, 4);
    off(); off(); retired();
  }
  assert.equal(clicks, 100);
  assert.equal(field.owner.shortcuts.size, 0);
  const off = app.addShortcut(key, 4, () => {
    field.events.get('input')({text:'Тест №42'});
  });
  port.shortcut(key, 4);
  await app.applied();
  assert.equal(port.clipboard.length, 1);
  assert.ok(port.clipboard[0] === 'Тест №42');
  assert.equal(app.instance.submissions(), 1);
  assert.equal(app.instance.clicks, 0);
  assert.equal(port.all('text')[0].props.text.trim(), 'Submitted 1');
  const stale = field.owner.shortcuts.get('117/4');
  port.close();
  stale(); off();
  assert.ok(app.app.destroyed);
  let refused = false;
  try { app.instance.clipboard.writeText('closed'); } catch { refused = true; }
  assert.ok(refused);
  assert.equal(port.clipboard.length, 1);
  console.log('PASS installed AOT, 100 shortcut cycles, synthetic form, clipboard and close');
}).catch(error => {console.error(error); process.exitCode = 1;});
`
  await mkdir('out/native-commands', {recursive:true})
  await writeFile('out/native-commands/probe.js', code)
}
