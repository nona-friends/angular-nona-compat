import { Component, CUSTOM_ELEMENTS_SCHEMA, input, output, type SimpleChanges } from '@angular/core';
import { CipherType, toCipherTypeName } from '@bitwarden/common/vault/enums';
import { CreditCardNumberPipe } from '@bitwarden/vault/pipes/credit-card-number.pipe';
import { CustomFieldsComponent, customFieldError } from './custom-fields.js';
import { GeneratorComponent } from './generator.js';
import { VerificationCode } from './verification-code.js';
import type { CustomField, Folder, VaultItem } from './model.js';

interface Field {
  key: string;
  label: string;
  sensitive?: boolean;
}

const personalName = [
  { key: 'firstName', label: 'First name' },
  { key: 'middleName', label: 'Middle name' },
  { key: 'lastName', label: 'Last name' },
];
const documentDates = [
  { key: 'issueDate', label: 'Issue date' },
  { key: 'expirationDate', label: 'Expiration date' },
];

const fieldsByType: Record<CipherType, readonly Field[]> = {
  [CipherType.Login]: [
    { key: 'username', label: 'Username' },
    { key: 'password', label: 'Password', sensitive: true },
    { key: 'uri', label: 'Website' },
    { key: 'totp', label: 'Authenticator key', sensitive: true },
  ],
  [CipherType.SecureNote]: [],
  [CipherType.Card]: [
    { key: 'cardholderName', label: 'Cardholder name' },
    { key: 'number', label: 'Card number', sensitive: true },
    { key: 'brand', label: 'Brand' },
    { key: 'expMonth', label: 'Expiration month' },
    { key: 'expYear', label: 'Expiration year' },
    { key: 'code', label: 'Security code', sensitive: true },
  ],
  [CipherType.Identity]: [
    { key: 'title', label: 'Title' },
    ...personalName,
    { key: 'username', label: 'Username' },
    { key: 'company', label: 'Company' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'ssn', label: 'Social security number', sensitive: true },
    { key: 'passportNumber', label: 'Passport number', sensitive: true },
    { key: 'licenseNumber', label: 'License number', sensitive: true },
    { key: 'address1', label: 'Address line 1' },
    { key: 'address2', label: 'Address line 2' },
    { key: 'address3', label: 'Address line 3' },
    { key: 'city', label: 'City' },
    { key: 'state', label: 'State or province' },
    { key: 'postalCode', label: 'Postal code' },
    { key: 'country', label: 'Country' },
  ],
  [CipherType.SshKey]: [
    { key: 'privateKey', label: 'Private key', sensitive: true },
    { key: 'publicKey', label: 'Public key' },
    { key: 'keyFingerprint', label: 'Key fingerprint' },
  ],
  [CipherType.BankAccount]: [
    { key: 'bankName', label: 'Bank name' },
    { key: 'nameOnAccount', label: 'Name on account' },
    { key: 'accountType', label: 'Account type' },
    { key: 'accountNumber', label: 'Account number', sensitive: true },
    { key: 'routingNumber', label: 'Routing number', sensitive: true },
    { key: 'branchNumber', label: 'Branch number' },
    { key: 'pin', label: 'PIN', sensitive: true },
    { key: 'swiftCode', label: 'SWIFT code' },
    { key: 'iban', label: 'IBAN', sensitive: true },
    { key: 'bankContactPhone', label: 'Bank phone' },
  ],
  [CipherType.DriversLicense]: [
    ...personalName,
    { key: 'dateOfBirth', label: 'Date of birth', sensitive: true },
    { key: 'licenseNumber', label: 'License number', sensitive: true },
    { key: 'issuingCountry', label: 'Issuing country' },
    { key: 'issuingState', label: 'Issuing state' },
    { key: 'issuingAuthority', label: 'Issuing authority' },
    { key: 'licenseClass', label: 'License class' },
    ...documentDates,
  ],
  [CipherType.Passport]: [
    { key: 'surname', label: 'Surname' },
    { key: 'givenName', label: 'Given name' },
    { key: 'passportNumber', label: 'Passport number', sensitive: true },
    { key: 'passportType', label: 'Passport type' },
    { key: 'nationalIdentificationNumber', label: 'National ID', sensitive: true },
    { key: 'dateOfBirth', label: 'Date of birth', sensitive: true },
    { key: 'sex', label: 'Sex' },
    { key: 'birthPlace', label: 'Birthplace' },
    { key: 'nationality', label: 'Nationality' },
    { key: 'issuingCountry', label: 'Issuing country' },
    { key: 'issuingAuthority', label: 'Issuing authority' },
    ...documentDates,
  ],
};

@Component({
  selector: 'vault-editor',
  standalone: true,
  imports: [CreditCardNumberPipe, GeneratorComponent, CustomFieldsComponent, VerificationCode],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './editor.html',
})
export class ItemEditorComponent {
  readonly item = input.required<VaultItem>();
  readonly folders = input.required<Folder[]>();
  readonly saved = output<VaultItem>();
  readonly cancelled = output<void>();
  readonly types = CipherType;
  readonly pageSize = 5;

  draft!: VaultItem;
  typeName = '';
  fields: readonly Field[] = [];
  page = 0;
  tab: 'details' | 'organize' | 'custom' | 'history' = 'details';
  customFields: CustomField[] = [];
  generating = false;
  revealed = '';

  ngOnChanges(changes: SimpleChanges) {
    if (!changes['item']) return;
    const item = this.item();
    this.draft = { ...item, fields: { ...item.fields } };
    this.customFields = (item.customFields ?? []).map(field => ({ ...field }));
    this.typeName = toCipherTypeName(item.type)?.replace(/([a-z])([A-Z])/g, '$1 $2') ?? '';
    this.fields = fieldsByType[item.type];
    this.generating = false;
    this.showPage(0);
  }

  showPage(page: number) {
    this.showTab('details');
    this.page = page;
  }

  showTab(tab: ItemEditorComponent['tab']) {
    this.revealed = '';
    this.tab = tab;
  }

  get error() {
    if (!this.draft.name.trim()) return 'Enter an item name to save.';
    return customFieldError(this.customFields, this.draft.type);
  }

  toggleReveal(key: string) {
    this.revealed = this.revealed === key ? '' : key;
  }

  get cardBrand() {
    // The upstream pipe looks up brand names on a plain object.
    const brand = this.draft.fields['brand'] ?? '';
    return Object.hasOwn(Object.prototype, brand) ? 'Other' : brand;
  }

  usePassword(password: string) {
    this.draft.fields['password'] = password;
    this.generating = false;
  }

  save() {
    if (this.error) return;
    const customFields = this.customFields.map(field => ({ ...field, name: field.name.trim() }));
    this.saved.emit({ ...this.draft, name: this.draft.name.trim(), fields: { ...this.draft.fields }, customFields });
  }
}
