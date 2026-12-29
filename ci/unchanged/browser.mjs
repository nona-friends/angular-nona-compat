// Standard browser bundle from ngc output with Angular's partial library linker.
import {transformAsync} from '@babel/core'
import linker from '@angular/compiler-cli/linker/babel'
import {build} from 'esbuild'
import {readFileSync, writeFileSync} from 'node:fs'

const result = await build({
  entryPoints: ['dist/src/main.js'], outfile: 'dist/browser.js', bundle: true,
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
