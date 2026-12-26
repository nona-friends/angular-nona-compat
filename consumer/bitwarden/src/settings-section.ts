import { Component, input } from '@angular/core';

// Each page projects its native controls, keeping the draft on the parent
// across navigation. Search reuses these controls in relevance order.
@Component({
  standalone: true,
  selector: 'vault-settings-section',
  host: { gap: '8' },
  template: `
    @if (heading()) { <h3>{{ heading() }}</h3> }
    <ng-content />
  `,
})
export class NativeSettingsSection {
  readonly heading = input.required<string>();
}
