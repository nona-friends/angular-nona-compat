import { openNative } from 'angular-nona-compat';
import { Desk } from './desk-components.js';
declare const process: {getBuiltinModule(name: string): any};

void openNative(process.getBuiltinModule('nona:gui'), Desk, 'ticket-desk',
  {title:'Заявки Angular', width:860, height:700}).then(app => {
    app.addShortcut(114, 4, () => (app.instance as Desk).store.sort());
    console.log('ready');
  });
