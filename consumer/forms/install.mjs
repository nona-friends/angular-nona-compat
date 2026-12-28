// Run after the core-only installed consumer has passed. Angular declares
// platform-browser as a peer of Forms. It must remain outside the bundle.
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { checkForms } from './check.mjs'

export async function testInstalledForms({ directory, version, major, npm, run, elf }) {
  const peers = ['common', 'forms', 'platform-browser'].map(name => '@angular/' + name)
  const install = (...args) => run(process.execPath, [npm, ...args,
    '--ignore-scripts', '--no-audit', '--no-fund'], directory)
  install('install', '--save-exact', ...peers.map(name => name + '@' + version))
  install('ci', '--offline')
  const lock = JSON.parse(await readFile(resolve(directory, 'package-lock.json'), 'utf8'))
  for (const name of ['@angular/core', ...peers]) {
    const row = lock.packages['node_modules/' + name]
    assert.equal(row.version, version)
    assert.match(row.integrity, /^sha512-/)
  }
  const fixture = resolve(directory, 'forms')
  await mkdir(fixture)
  for (const name of ['main.ts', 'app.html']) {
    await copyFile(new URL(name, import.meta.url), resolve(fixture, name))
  }
  const cli = ['node_modules/angular-nona-compat/consumer-cli.mjs', major, 'forms', 'main.ts']
  const result = run(process.execPath, [...cli, 'forms.js', '--no-platform-browser'], directory)
  assert.match(result, /platform-browser: absent/)
  console.log(result)
  await checkForms(await readFile(resolve(directory, 'forms.js'), 'utf8'))
  if (elf) {
    console.log(run(process.execPath, [...cli, 'forms-elf', '--no-platform-browser', '--elf'], directory))
    await mkdir('out/forms', {recursive:true})
    await copyFile(resolve(directory, 'forms-elf'), 'out/forms/consumer-forms')
  }
}
