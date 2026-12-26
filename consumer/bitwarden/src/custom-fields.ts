import { Component, CUSTOM_ELEMENTS_SCHEMA, input, output } from '@angular/core';
import {
  CardLinkedId, CipherType, FieldType, IdentityLinkedId, LoginLinkedId,
} from '@bitwarden/common/vault/enums';
import type { CustomField } from './model.js';

const linkLabels: Record<string, string> = {
  ExpMonth: 'Expiration month',
  ExpYear: 'Expiration year',
  Code: 'Security code',
  Number: 'Card number',
  Ssn: 'Social security number',
};

function linkOptions(sources: Record<string, number>) {
  return Object.entries(sources).map(([key, id]) => ({
    id,
    label: linkLabels[key] ?? key.replace(/([a-z])([A-Z0-9])/g,
      (_, end, start) => end + ' ' + start.toLowerCase()),
  }));
}

const linksByType: Partial<Record<CipherType, ReturnType<typeof linkOptions>>> = {
  [CipherType.Login]: linkOptions(LoginLinkedId),
  [CipherType.Card]: linkOptions(CardLinkedId),
  [CipherType.Identity]: linkOptions(IdentityLinkedId),
};

export function customFieldError(fields: CustomField[], type: CipherType) {
  for (const [index, field] of fields.entries()) {
    if (!field.name.trim()) return `Enter a name for custom field ${index + 1}.`;
    if (field.type === FieldType.Linked && !linksByType[type]?.some(link => link.id === field.linkedId)) {
      return `Choose a source or remove custom field ${index + 1}.`;
    }
  }
  return '';
}

@Component({
  selector: 'vault-custom-fields',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './custom-fields.html',
})
export class CustomFieldsComponent {
  readonly cipherType = input.required<CipherType>();
  readonly readOnly = input(false);
  readonly fields = input.required<CustomField[]>();
  readonly changed = output<CustomField[]>();
  readonly types = FieldType;
  position = 0;
  revealed = false;

  get links() {
    return linksByType[this.cipherType()] ?? [];
  }

  select(position: number) {
    this.revealed = false;
    this.position = position;
  }

  add(type: FieldType) {
    const field: CustomField = { name: '', value: '', type };
    if (type === FieldType.Boolean) field.value = 'false';
    if (type === FieldType.Linked) {
      if (!this.links.length) return;
      field.linkedId = this.links[0].id;
    }
    this.select(this.fields().length);
    this.changed.emit([...this.fields(), field]);
  }

  move(direction: -1 | 1) {
    const target = this.position + direction;
    const fields = [...this.fields()];
    if (target < 0 || target >= fields.length) return;
    const [field] = fields.splice(this.position, 1);
    fields.splice(target, 0, field);
    this.select(target);
    this.changed.emit(fields);
  }

  remove() {
    const fields = this.fields().filter((_, index) => index !== this.position);
    this.select(Math.max(0, Math.min(this.position, fields.length - 1)));
    this.changed.emit(fields);
  }

  update(patch: Partial<CustomField>) {
    this.changed.emit(this.fields().map((field, index) =>
      index === this.position ? { ...field, ...patch } : field));
  }

  link(value: string) {
    const source = this.links.find(option => String(option.id) === value);
    if (source) this.update({ linkedId: source.id, value: '' });
  }
}
