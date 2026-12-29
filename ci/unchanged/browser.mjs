// Standard browser bundle from ngc output with Angular's partial library linker.
import {transformAsync} from '@babel/core'
import linker from '@angular/compiler-cli/linker/babel'
import {build} from 'esbuild'
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const options = existsSync('angular.json')
  ? JSON.parse(readFileSync('angular.json','utf8')).projects.sample.architect.build.options
  : {browser:'src/main.ts'}
const result = await build({
  entryPoints: ['dist/' + options.browser.replace(/\.ts$/, '.js')], outfile: 'dist/browser.js', bundle: true,
  inject: (options.polyfills ?? []).map(name => fileURLToPath(import.meta.resolve(name))),
  format: 'esm', platform: 'browser', metafile: true,
  plugins: [{name: 'angular', setup(builder) {
    builder.onLoad({filter: /\.m?js$/}, async ({path}) => {
      const code = readFileSync(path, 'utf8')
      if (!code.includes('ɵɵngDeclare')) return
      const linked = await transformAsync(code, {filename: path, configFile: false, babelrc: false,
        plugins: [[linker, {linkerJitMode: false}]]})
      return {contents: linked.code, loader:'js'}
    })
  }}],
})
writeFileSync('dist/inputs.json', JSON.stringify(Object.keys(result.metafile.inputs)))
