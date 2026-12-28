import { Component, Directive, ElementRef, Input, InjectionToken, Renderer2, ViewChild, booleanAttribute, inject, model,
  type OnChanges, type SimpleChanges } from '@angular/core';

export type NativeWidth = number | 'auto' | 'fill';
export type NativeTextAlign = 'start' | 'center' | 'end';

// Angular validates host property expressions against its DOM schema.
// Forward only the declared component inputs to the active native renderer.
@Directive({standalone: true})
export abstract class NativeBindings implements OnChanges {
  private readonly renderer = inject(Renderer2);
  private readonly host = inject(ElementRef);
  ngOnChanges(changes: SimpleChanges) {
    for (const key of Object.keys(changes)) {
      this.renderer.setProperty(this.host.nativeElement, key, changes[key].currentValue);
    }
  }
}

@Directive({standalone: true})
export abstract class NativeLayout extends NativeBindings {
  @Input() width: NativeWidth | null | undefined;
  @Input() gap: number | null | undefined;
  @Input() padding: number | null | undefined;
}

@Component({ selector: 'n-column', standalone: true, template: '<ng-content />' })
export class NColumn extends NativeLayout {}

@Component({ selector: 'n-row', standalone: true, template: '<ng-content />' })
export class NRow extends NativeLayout {}

@Component({selector: 'n-text', standalone: true, template: '<ng-content />'})
export class NText extends NativeBindings {
  @Input() width: NativeWidth | null | undefined;
  @Input() height: number | null | undefined;
  @Input() padding: number | null | undefined;
  @Input() radius: number | null | undefined;
  @Input() fontSize: number | null | undefined;
  @Input() lineHeight: number | null | undefined;
  @Input() textAlign: NativeTextAlign | null | undefined;
  @Input() color: string | null | undefined;
  @Input() background: string | null | undefined;
}

@Component({selector: 'n-button', standalone: true, template: '<ng-content />'})
export class NButton extends NativeBindings {
  @Input({transform: booleanAttribute}) disabled = false;
  @Input({transform: booleanAttribute}) autofocus = false;
}

// The optional forms directive owns the displayed value in forms mode.
// Keeping this port in core avoids an @angular/forms dependency in other apps.
export interface TextFieldBinding {
  text(): string;
  disabled(): boolean;
  edit(text: string): void;
  touch(): void;
}
export const TEXT_FIELD_BINDING = new InjectionToken<TextFieldBinding>('NInput forms');

// Keep the inner entry on Angular's custom renderer instruction path even
// with the Angular 22 compiler's optimization for directive-free templates.
@Directive({selector: 'input[nonaEntry]', standalone: true})
export class NativeEntry {}

@Component({
  selector: 'n-input', standalone: true, imports: [NativeEntry],
  host: { 'data-nona-field': 'text' },
  template: `
    <input nonaEntry #entry type="text" [value]="displayValue()" [disabled]="disabled || binding?.disabled() === true" [autofocus]="autofocus"
      [placeholder]="placeholder" (input)="edit(entry.value)" (blur)="binding?.touch()">
    @if (placeholder && !displayValue()) { <span>{{ placeholder }}</span> }
  `,
})
export class NInput {
  readonly value = model('');
  protected readonly binding = inject(TEXT_FIELD_BINDING, { self: true, optional: true });
  displayValue() { return this.binding?.text() ?? this.value(); }
  protected edit(text: string) {
    if (this.binding) this.binding.edit(text);
    else this.value.set(text);
  }
  @Input() placeholder = '';
  @Input({transform: booleanAttribute}) disabled = false;
  @Input({transform: booleanAttribute}) autofocus = false;
  @ViewChild('entry', {static: true}) private entry!: ElementRef<{focus(): void}>;
  focus() { this.entry.nativeElement.focus(); }
}
