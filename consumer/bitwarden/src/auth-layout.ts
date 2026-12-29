import { NgTemplateOutlet } from '@angular/common';
import { Component, CUSTOM_ELEMENTS_SCHEMA, input } from '@angular/core';
import { I18nService } from '@bitwarden/common/platform/abstractions/i18n.service';
import { I18nPipe } from '@bitwarden/ui-common';

export interface AuthPage {
  title: string;
  subtitle: string;
  hostname: string;
}

const layoutMessages: Pick<I18nService, 't'> = {
  t(id) {
    if (id === 'accessing') return 'Accessing';
    throw Error('Unsupported authentication layout message ' + id);
  },
};

@Component({
  standalone: true,
  selector: 'bit-landing-header',
  template: '<ng-content></ng-content>',
})
export class NativeLandingHeader {
  readonly hideLogo = input.required<boolean>();
}

@Component({
  standalone: true,
  selector: 'bit-landing-hero',
  template: `
    <h1>{{ title() }}</h1>
    @if (subtitle()) { <p>{{ subtitle() }}</p> }
  `,
})
export class NativeLandingHero {
  readonly icon = input.required<null>();
  readonly title = input.required<string>();
  readonly subtitle = input.required<string>();
  readonly heroTextAlignment = input.required<'center' | 'left'>();
}

@Component({
  standalone: true,
  selector: 'vault-auth-layout',
  imports: [NgTemplateOutlet, I18nPipe, NativeLandingHeader, NativeLandingHero],
  providers: [{ provide: I18nService, useValue: layoutMessages }],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './upstream/components/anon-layout/anon-layout.component.html',
})
export class AuthLayoutComponent {
  readonly page = input.required<AuthPage>();

  protected title() { return this.page().title; }
  protected subtitle() { return this.page().subtitle; }
  protected hostname() { return this.page().hostname; }
  protected showReadonlyHostname() { return this.hostname().length > 0; }

  // Keep the Desktop template's card, secondary content and footer slots.
  // The remaining bit-landing-* containers use native column layout.
  protected hideCardWrapper() { return false; }
  protected hideFooter() { return false; }
  protected hideBackgroundIllustration() { return true; }
  protected hideLogo() { return true; }
  protected hidePageIcon() { return true; }
  protected icon() { return null; }
  protected heroTextAlignment() { return 'center' as const; }
  protected resolvedMaxWidth() { return 'md'; }
  protected contentVerticalPadding() { return 'compact'; }
  protected footerVerticalPadding() { return 'compact'; }
  protected footerLayoutClasses() { return ''; }
  protected readonly hideYearAndVersion = true;
  protected readonly year = '';
  protected version() { return ''; }
}
