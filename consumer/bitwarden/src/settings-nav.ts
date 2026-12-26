import {
  ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, computed, inject, input, output,
} from '@angular/core';
import { DesktopLanguage } from './language.js';
import { I18nPipe } from '@bitwarden/ui-common';
import { SETTINGS_PAGES, type SettingsPageId } from './upstream/settings/settings-pages.js';

export type Section = SettingsPageId | 'all';

@Component({
  standalone: true,
  selector: 'bit-nav-group',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-row [gap]="8">
      <h2>{{ text() }}</h2>
      <ng-content />
      <button type="button" [disabled]="nav.active('all')" (click)="nav.navigated.emit('all')">{{ language.label('All settings') }}</button>
    </n-row>
  `,
})
export class NativeSettingsNavGroup {
  readonly language = inject(DesktopLanguage);
  readonly text = input.required<string>();
  readonly route = input.required<'settings'>();
  readonly icon = input.required<'bwi-cog'>();
  protected readonly nav = inject(SettingsNavComponent);
}

@Component({
  standalone: true,
  selector: 'bit-nav-item',
  template: `
    <button type="button" [disabled]="nav.active(page())" (click)="nav.navigated.emit(page())">{{ text() }}</button>
  `,
})
export class NativeSettingsNavItem {
  readonly text = input.required<string>();
  readonly route = input.required<string>();
  protected readonly nav = inject(SettingsNavComponent);
  protected readonly page = computed(() => {
    const page = SETTINGS_PAGES.find(candidate => 'settings/' + candidate.id === this.route());
    if (!page) throw Error('Unsupported settings destination');
    return page.id;
  });
}

@Component({
  standalone: true,
  selector: 'app-settings-nav',
  imports: [I18nPipe, NativeSettingsNavGroup, NativeSettingsNavItem],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './upstream/settings/settings-nav.component.html',
})
export class SettingsNavComponent {
  readonly current = input.required<Section>();
  readonly hasQuery = input(false);
  readonly navigated = output<Section>();
  protected readonly pages = SETTINGS_PAGES;

  // Desktop gates the new navigation behind a rollout flag. GTK has only this layout.
  protected enabled() { return true; }

  active(page: Section) { return !this.hasQuery() && this.current() === page; }
}
