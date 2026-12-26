import { Component, Directive, input, NgModule } from '@angular/core';
import { ItemGroupComponent } from '@bitwarden/components/item/item-group.component';
import type { DeviceDisplayData } from './upstream/devices/device-management.component.js';

// The shared sort utility declares both compact and table comparators.
export type SortDirection = 'asc' | 'desc';
export type SortFn = (a: DeviceDisplayData, b: DeviceDisplayData, direction?: SortDirection) => number;

@Component({
  selector: 'bit-item',
  standalone: true,
  host: { role: 'listitem' },
  template: '<ng-content />',
})
export class Item {}

@Component({
  selector: 'bit-item-content, button[bit-item-content]',
  standalone: true,
  template: '<ng-content /><ng-content select="[slot=secondary]" />',
})
export class ItemContent {}

@Directive({ selector: 'span[bitBadge]', standalone: true })
export class TextBadge {
  readonly variant = input.required<'warning' | 'primary'>();
}

@NgModule({ imports: [ItemGroupComponent, Item, ItemContent], exports: [ItemGroupComponent, Item, ItemContent] })
export class ItemModule {}

@NgModule({ imports: [TextBadge], exports: [TextBadge] })
export class BadgeModule {}
