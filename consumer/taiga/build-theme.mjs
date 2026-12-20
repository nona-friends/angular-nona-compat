import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import less from 'less';

const filename = resolve('node_modules/@taiga-ui/core/styles/taiga-ui-theme.less');
const {css} = await less.render(await readFile(filename, 'utf8'), {filename, paths: [resolve('node_modules')]});
await writeFile('src/theme.ts', 'export const theme = ' + JSON.stringify(css) + ';\n');
