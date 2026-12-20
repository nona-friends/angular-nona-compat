import { Component, signal } from '@angular/core';
import { openNative } from './native.js';
import type { Gui } from './scene.js';

@Component({
  standalone: true,
  selector: 'styled-child',
  template: '<p class="note">Child</p>',
  styles: ['.note { color: #008800; }'],
})
class Child {}

@Component({
  standalone: true,
  selector: 'styled-app',
  imports: [Child],
  template: `<div class="panel" [class.active]="active()">
    <p class="note" [style.font-size.px]="active() ? 24 : 18">Parent</p>
    <styled-child />
    <section class="row"><p>Inherited</p><p class="reset">Reset</p></section>
    <button (click)="active.set(!active())">Change</button>
  </div>`,
  styles: [`:host { --accent: #123456; color: var(--accent); }
    .panel { display: flex; flex-direction: column; padding: 12px; gap: 8px; background-color: #eeeeee; }
    .panel > .note { color: #aa0000; }
    .panel.active > .note { color: var(--accent); }
    .panel.active { padding: 20px; }
    .row { display: flex; gap: .25rem; }
    button { background-color: #123456; color: #ffffff; border-radius: 6px; }
    .active button { background-color: #008800; }
    .row > :first-child { font-weight: bold; }
    .active .reset { background-color: rgb(255,170,0); }
    .reset { color: var(--missing, var(--accent)); }
    .active .reset { color: #660066 !important; }
    .active .reset:is(p, label) { color: #000000; }`],
})
class App { readonly active = signal(false); }

export function openStyled(gui: Gui) {
  return openNative(gui, App, 'styled-app', {title: 'CSS fixture', width: 400, height: 260}, [], {
    stylesheets: ['p { font-size: 16px; } .note { color: #0000ff; } @media screen { section { border-radius: .5rem; } }'],
  });
}
