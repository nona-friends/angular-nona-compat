import { CipherType } from '@bitwarden/common/vault/enums';
import { Component, computed, CUSTOM_ELEMENTS_SCHEMA, input, output } from '@angular/core';
import { CopyActions, type CopyFieldAction } from '@bitwarden/vault/copy-fields';
import { permitsTeamCode } from './cipher-map.js';
import type { VaultItem } from './model.js';
import { verificationCode } from './sdk.js';

export type CopyField = CopyFieldAction;
export interface CopyOption { field: CopyField; label: string; enabled: boolean }

const labels: Record<CopyField, string> = {
  username: 'Copy username', password: 'Copy password', totp: 'Copy verification code',
  cardNumber: 'Copy card number', securityCode: 'Copy security code',
  address: 'Copy address', email: 'Copy email', phone: 'Copy phone', secureNote: 'Copy note',
  privateKey: 'Copy private key', publicKey: 'Copy public key', keyFingerprint: 'Copy fingerprint',
  nameOnAccount: 'Copy name on account', accountNumber: 'Copy account number',
  routingNumber: 'Copy routing number', branchNumber: 'Copy branch number', pin: 'Copy PIN',
  iban: 'Copy IBAN', swiftCode: 'Copy SWIFT code',
  firstNameLicense: 'Copy first name', middleNameLicense: 'Copy middle name', lastNameLicense: 'Copy last name',
  licenseNumber: 'Copy license number', givenName: 'Copy given name', surname: 'Copy surname',
  passportNumber: 'Copy passport number', nationalIdentificationNumber: 'Copy national ID',
};

const fields: Record<CipherType, readonly CopyField[]> = {
  [CipherType.Login]: ['username', 'password', 'totp'],
  [CipherType.Card]: ['cardNumber', 'securityCode'],
  [CipherType.Identity]: ['username', 'email', 'phone', 'address'],
  [CipherType.SecureNote]: ['secureNote'],
  [CipherType.SshKey]: ['privateKey', 'publicKey', 'keyFingerprint'],
  [CipherType.BankAccount]: ['nameOnAccount', 'accountNumber', 'routingNumber', 'branchNumber', 'pin', 'iban', 'swiftCode'],
  [CipherType.DriversLicense]: ['firstNameLicense', 'middleNameLicense', 'lastNameLicense', 'licenseNumber'],
  [CipherType.Passport]: ['givenName', 'surname', 'passportNumber', 'nationalIdentificationNumber'],
};

const keys: Partial<Record<CopyField, string>> = {
  cardNumber: 'number', securityCode: 'code',
  firstNameLicense: 'firstName', middleNameLicense: 'middleName', lastNameLicense: 'lastName',
};

function address({address1, address2, address3, city, state, postalCode, country}: Record<string, string>) {
  const present = (part: string) => !!part?.trim();
  const street = [address1, address2, address3].filter(present).join(', ');
  const locality = [city, state, postalCode].some(present)
    ? [present(city) ? city : '-', state, present(postalCode) ? postalCode : '-'].filter(present).join(', ')
    : '';
  return [street, locality, country].filter(present).join('\n');
}

// Never put a field value on a button, in a pending action or in a log.
export function copyOptions(item: VaultItem): CopyOption[] {
  if (item.deleted) return [];
  return fields[item.type].map(field => {
    const enabled = field === 'totp' ? permitsTeamCode(item) && !!item.fields.totp :
      field === 'address' ? !!address(item.fields) :
      field === 'secureNote' ? !!item.notes : !!item.fields[keys[field] ?? field];
    return { field, label: labels[field], enabled };
  });
}

export function expandedCopy(item: VaultItem, quick: boolean) {
  return quick && (item.type === CipherType.Login || item.type === CipherType.Card);
}

export function singleCopy(item: VaultItem, options: CopyOption[]) {
  const enabled = options.filter(option => option.enabled);
  return item.type !== CipherType.SshKey && enabled.length === 1 ? enabled[0] : undefined;
}

export function needsConfirmation(item: VaultItem, field: CopyField) {
  return !!item.reprompt && CopyActions[field].protected;
}

export function copyValue(item: VaultItem, field: CopyField): string {
  if (!copyOptions(item).some(option => option.field === field && option.enabled)) {
    throw Error('Unavailable field');
  }
  const value = field === 'totp' ? verificationCode(item.fields.totp, Date.now()).code :
    field === 'address' ? address(item.fields) :
    field === 'secureNote' ? item.notes : item.fields[keys[field] ?? field];
  if (!value) throw Error('Missing copy value');
  return value;
}

@Component({
  standalone: true,
  selector: 'vault-copy-actions',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (expanded()) {
      <n-row [gap]="6">
        @for (option of options(); track option.field) {
          <button type="button" [disabled]="!option.enabled" (click)="requested.emit(option.field)"
            [attr.aria-label]="option.label + ' from ' + caption()">{{ option.label }}</button>
        }
      </n-row>
    } @else {
      <button type="button" [disabled]="!available()" (click)="requested.emit(single()?.field)"
        [attr.aria-label]="(single()?.label ?? 'Copy') + ' from ' + caption()">{{ single()?.label ?? 'Copy' }}</button>
    }
  `,
})
export class CopyButtons {
  readonly item = input.required<VaultItem>();
  readonly quick = input.required<boolean>();
  readonly requested = output<CopyField | undefined>();
  readonly caption = computed(() => Array.from(this.item().name).slice(0, 80).join(''));
  readonly options = computed(() => copyOptions(this.item()));
  readonly available = computed(() => this.options().some(option => option.enabled));
  readonly single = computed(() => singleCopy(this.item(), this.options()));
  readonly expanded = computed(() => expandedCopy(this.item(), this.quick()));
}
