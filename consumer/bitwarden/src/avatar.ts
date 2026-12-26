import { Component, computed, input } from '@angular/core';
import { NText } from 'angular-nona-compat';
import { validAlias } from './storage.js';
import { AvatarColors } from './upstream/avatar/colors.js';
import { DesktopInitials } from './upstream/avatar/initials.js';

@Component({
  selector: 'app-avatar',
  standalone: true,
  imports: [NText],
  template: `
    @if (badge(); as value) {
      <n-text [width]="40" [height]="40" [radius]="20" [background]="value.background"
        [color]="value.color" [fontSize]="16" [lineHeight]="20" [padding]="8"
        textAlign="center">{{ value.initials }}</n-text>
    }
  `,
})
export class AvatarComponent {
  // The switcher uses the local alias for both the display text and the
  // stable account ID. Never consult an email, vault entry or remote image.
  readonly alias = input.required<string>();
  readonly badge = computed(() => {
    const alias = this.alias();
    if (!validAlias(alias)) return null;
    const background = AvatarColors.stringToColor(alias);
    return {
      initials: DesktopInitials.from(alias),
      background,
      color: AvatarColors.pickTextColorBasedOnBgColor(background, DesktopInitials.contrastThreshold),
    };
  });
}
