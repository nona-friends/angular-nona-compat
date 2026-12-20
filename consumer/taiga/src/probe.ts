import { openMuseum, type Configuration } from './main.js';
declare const process: {getBuiltinModule(name: string): any};
const config = {enabledCarousel:false, changeInterval:{name:'EVERY_HOUR',timestamp:3600000}};
const api = {async getConfig() { return config; }, async saveConfig(next: Configuration) { Object.assign(config,next); console.log('SAVE', next.enabledCarousel, next.changeInterval.name); return config; }};
async function launch() {
    const app = await openMuseum(process.getBuiltinModule('nona:gui'), api);
    (globalThis as any).museum = app;
    console.log('ready');
}
(globalThis as any).reopenMuseum = launch;
void launch();
