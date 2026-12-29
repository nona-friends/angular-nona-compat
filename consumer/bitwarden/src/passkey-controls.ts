import { Component, Directive, input } from '@angular/core';

// The pinned templates name SVG and icon controls. Only native text and
// buttons reach the renderer. Decorative symbols do not replace the title.
@Component({
  selector: 'bit-svg',
  standalone: true,
  template: '<span>{{ content() }}</span>',
})
export class SvgComponent {
  readonly content = input.required<string>();
  readonly ariaLabel = input<string>();
}

@Directive({
  selector: 'button[bitIconButton]',
  standalone: true,
  host: { '[attr.aria-label]': '"× " + label()' },
})
export class BitIconButtonComponent {
  readonly label = input.required<string>();
}

@Directive({
  selector: 'button[bitButton][slot=button]',
  standalone: true,
  host: { 'autofocus': '' },
})
export class ClosePasskey {}

@Component({
  selector: 'bit-section',
  standalone: true,
  template: '<section><ng-content /></section>',
})
export class SectionComponent {}

@Component({
  selector: 'bit-status-lockup',
  standalone: true,
  template: `
    <ng-content select="[slot=graphic]" />
    <p><ng-content select="[slot=title]" /></p>
    <p><ng-content select="[slot=description]" /></p>
    <ng-content select="[slot=button]" />
  `,
})
export class StatusLockupComponent {}
