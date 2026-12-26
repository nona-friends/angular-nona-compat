import {
  ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, computed, inject, input, output,
} from '@angular/core';
import { DesktopLanguage } from './language.js';

@Component({
  standalone: true,
  selector: 'bit-header',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <ng-content select="[slot=breadcrumbs]" />
    <n-row [gap]="8">
      <ng-content select="[slot=title-prefix]" />
      <h1>{{ title() }}</h1>
      <ng-content select="[slot=title-suffix]" />
      <ng-content />
    </n-row>
    <ng-content select="[slot=subtitle]" />
    <ng-content select="[slot=tabs]" />
  `,
})
export class NativeHeader {
  readonly title = input.required<string>();
  readonly icon = input.required<null>();
}

@Component({
  standalone: true,
  selector: 'app-header',
  imports: [NativeHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './upstream/layout/header/desktop-header.component.html',
})
export class DesktopHeaderComponent {
  // Every native caller supplies the title. The pinned template also binds
  // an optional icon, which the text-only GTK header leaves unset.
  readonly title = input.required<string>();
  protected readonly resolvedTitle = this.title;
  protected icon() { return null; }
}

@Component({
  standalone: true,
  selector: 'bit-nav-logo',
  template: '<h2><ng-content /></h2>',
})
export class NativeNavLogo {}

@Component({
  standalone: true,
  selector: 'bit-side-nav',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <n-column [gap]="8">
      <ng-content select="bit-nav-logo" />
      <ng-content />
      <ng-content select="[slot=account]" />
    </n-column>
    <!-- The native app has no product tour. Capture the optional callout
         in an uninstantiated template so it cannot enter the default slot. -->
    <ng-template><ng-content select="[slot=callout]" /></ng-template>
  `,
})
export class NativeSideNav {
  readonly variant = input.required<'primary'>();
}

@Component({
  standalone: true,
  selector: 'app-account-switcher-v2',
  host: { '[hidden]': '!visible()' },
  template: `
    @if (visible()) {
      <button type="button" [disabled]="nav.busy()" (click)="switchAccount()">{{ language.t('switchAccount') }}</button>
    }
  `,
})
export class NativeAccountSwitch {
  readonly language = inject(DesktopLanguage);
  readonly expanded = input.required<boolean>();
  readonly menuPosition = input.required<'above-start'>();
  protected readonly nav = inject(DesktopSideNavComponent);
  protected readonly visible = computed(() => this.expanded() && this.nav.accountSwitch());

  protected switchAccount() {
    if (this.visible() && !this.nav.busy()) this.nav.switched.emit();
  }
}

@Component({
  standalone: true,
  selector: 'app-side-nav',
  imports: [NativeSideNav, NativeAccountSwitch],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './upstream/layout/desktop-side-nav.component.html',
})
export class DesktopSideNavComponent {
  readonly accountSwitch = input(false);
  readonly busy = input(false);
  readonly switched = output<void>();

  // The fixed-width native sidebar is always expanded.
  protected variant() { return 'primary' as const; }
  protected readonly sideNavService = { open: () => true };
}
