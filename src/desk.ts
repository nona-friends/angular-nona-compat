import { createNativeApplication } from './runtime.js';
import { TreeNode, TreeRenderer } from './tree.js';
import { configurePlatform, scheduling } from './scheduling.js';
import { openNative } from './native.js';
import type { Gui } from './scene.js';

import { Desk } from './desk-components.js';

export { Desk } from './desk-components.js';

export async function openDesk() {
  configurePlatform();
  const host = new TreeNode('element', 'ticket-desk');
  const renderer = new TreeRenderer(host);
  const {app, destroy} = await createNativeApplication(renderer, scheduling);
  try {
    app.bootstrap(Desk, host.name);
    await app.whenStable();
    return {app, destroy, host, renderer};
  } catch (error) {
    destroy();
    throw error;
  }
}

export async function openNativeDesk(gui: Gui) {
  const app = await openNative(gui, Desk, 'ticket-desk',
    {title:'Заявки Angular', width:860, height:700});
  app.addShortcut(114, 4, () => (app.instance as Desk).store.sort());
  return app;
}
