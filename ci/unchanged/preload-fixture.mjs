import {createHash} from 'node:crypto'

export const files = {
  'src/preload.ts': 'import {contextBridge as bridge} from "electron";\n' +
    'import {shell as exposed} from "./exports";\n' +
    'bridge.exposeInMainWorld("shell", exposed);',
  'src/exports.ts': 'import flags from "./flags"; export const shell = {flags};',
  'src/flags.ts': 'import {isPreview as preview} from "./build";\n' +
    'export default {preview:preview(), unavailable:() => { throw Error("No IPC"); }};',
  'src/build.ts': 'declare const BUILD_KIND: string;\n' +
    'export function isPreview(): boolean { return BUILD_KIND === "preview"; }',
}

export function planFor(sources, kind = 'preview') {
  return {
    entry:'src/preload.ts', fields:['shell.flags.preview'], defines:{BUILD_KIND:kind},
    sources:Object.fromEntries(Object.entries(sources).map(([name,code]) =>
      [name,createHash('sha256').update(code).digest('hex')])),
  }
}
