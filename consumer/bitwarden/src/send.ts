import { Component, CUSTOM_ELEMENTS_SCHEMA, computed, input, output, signal } from '@angular/core';
import { AuthType, SendType, type SendAddRequest, type SendEditRequest, type SendId, type SendView } from '@bitwarden/sdk-internal';
import { SendDeletionDatePreset as Preset } from './upstream/common/send-deletion-date-preset.js';

const hour = 3_600_000;
const pageSize = 5;
export type Submission = { id: SendId; request: SendEditRequest } | { id?: never; request: SendAddRequest };

// Explicit editor projection. Never copy a Send's key, access ID or recipient
// addresses to the draft, render them or include them in an edit request.
function draftFor(source?: SendView) {
  return {
    id: source?.id,
    name: source?.name ?? '',
    text: source?.text?.text ?? '',
    hidden: source?.text?.hidden ?? false,
    notes: source?.notes ?? '',
    disabled: source?.disabled ?? false,
    hideEmail: source?.hideEmail ?? false,
    limit: source?.maxAccessCount?.toString() ?? '',
    count: source?.accessCount ?? 0,
    deletion: source?.deletionDate,
    expiration: source?.expirationDate,
    deleteHours: source ? '' : String(Preset.SevenDays),
    expireHours: '',
    clearExpiration: false,
    auth: source?.authType ?? AuthType.None,
  };
}

function positiveInteger(value: string, maximum: number) {
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= maximum;
}

function normalized(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

@Component({
  selector: 'vault-send',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './send.html',
})
export class SendComponent {
  readonly sends = input.required<SendView[]>();
  readonly saved = output<Submission>();
  readonly removed = output<SendId>();
  readonly linkRequested = output<SendId>();
  readonly cancelled = output<void>();
  readonly query = signal('');
  readonly page = signal(0);
  readonly results = computed(() => {
    const query = normalized(this.query().trim());
    return this.sends().filter(send => send.type === SendType.Text && send.id &&
      send.text?.text !== undefined && normalized(send.name).includes(query))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.results().length / pageSize)));
  readonly currentPage = computed(() => Math.min(this.page(), this.pages() - 1));
  readonly visible = computed(() => {
    const start = this.currentPage() * pageSize;
    return this.results().slice(start, start + pageSize);
  });

  mode: 'list' | 'view' | 'edit' | 'confirm' = 'list';
  draft = draftFor();
  options = false;
  showText = false;
  showNotes = false;
  private submitted = false;

  ngOnChanges() {
    // The parent replaces the input only after the SDK operation succeeds.
    // On failure it keeps the current array and the draft remains editable.
    if (this.submitted) this.backToList();
  }

  search(value: string) {
    this.query.set(value);
    this.page.set(0);
  }

  status(send: SendView) {
    if (send.disabled) return 'Disabled';
    const now = Date.now();
    if (Date.parse(send.deletionDate) <= now || (send.expirationDate && Date.parse(send.expirationDate) <= now)) {
      return 'Expired';
    }
    if (send.maxAccessCount !== undefined && send.accessCount >= send.maxAccessCount) return 'Limit reached';
    return 'Active';
  }

  access() {
    switch (this.draft.auth) {
      case AuthType.Email: return 'Email verification';
      case AuthType.Password: return 'Password required';
      case AuthType.None: return 'No authentication';
      default: return 'Existing authentication';
    }
  }

  canShowLink() {
    if (!this.draft.id || this.mode !== 'view') return false;
    const current = this.sends().find(send => send.id === this.draft.id);
    return !!current && this.status(current) === 'Active' && current.authType === AuthType.None;
  }

  requestLink() {
    if (this.draft.id && this.canShowLink()) this.linkRequested.emit(this.draft.id);
  }

  open(send?: SendView) {
    this.draft = draftFor(send);
    this.mode = send ? 'view' : 'edit';
    this.switchTab(false);
  }

  switchTab(options: boolean) {
    this.options = options;
    this.showNotes = false;
    this.showText = !options && !this.draft.hidden;
  }

  edit() {
    this.mode = 'edit';
    this.switchTab(false);
  }

  cancelEdit() {
    const original = this.sends().find(send => send.id && send.id === this.draft.id);
    this.submitted = false;
    if (original) this.open(original);
    else this.backToList();
  }

  backToList() {
    this.submitted = false;
    this.mode = 'list';
    this.draft = draftFor();
    this.showText = this.showNotes = false;
  }

  validation(now = Date.now()) {
    const d = this.draft;
    if (!d.name.trim() || !d.text.trim()) return 'Enter a name and text.';
    if (d.limit && !positiveInteger(d.limit, 2_147_483_647)) return 'Enter a positive whole access limit or leave it blank.';
    if (d.deleteHours || !d.deletion) {
      if (!positiveInteger(d.deleteHours, Preset.ThirtyDays)) return 'Delete after 1 to 720 whole hours.';
    }
    const deletion = d.deleteHours ? now + Number(d.deleteHours) * hour : Date.parse(d.deletion!);
    if (!(deletion > now)) return 'Choose a future deletion time.';
    if (d.expireHours && !positiveInteger(d.expireHours, Preset.ThirtyDays)) {
      return 'Expire after 1 to 720 whole hours or leave it blank.';
    }
    const expiration = d.expireHours ? now + Number(d.expireHours) * hour :
      !d.clearExpiration && d.expiration ? Date.parse(d.expiration) : undefined;
    if (expiration !== undefined && !(expiration <= deletion)) return 'Expiration must be at or before deletion.';
    return '';
  }

  save() {
    const now = Date.now();
    if (this.mode !== 'edit' || this.validation(now)) return;
    const d = this.draft;
    const after = (hours: string) => new Date(now + Number(hours) * hour).toISOString();
    const details = {
      name: d.name.trim(),
      notes: d.notes || undefined,
      viewType: { Text: { text: d.text, hidden: d.hidden } },
      disabled: d.disabled,
      hideEmail: d.hideEmail,
      maxAccessCount: d.limit ? Number(d.limit) : undefined,
      deletionDate: d.deleteHours ? after(d.deleteHours) : d.deletion!,
      expirationDate: d.expireHours ? after(d.expireHours) : d.clearExpiration ? undefined : d.expiration,
    };
    this.submitted = true;
    this.showText = this.showNotes = false;
    if (d.id) this.saved.emit({ id: d.id, request: { ...details, auth: { type: 'preserve' } } });
    else {
      this.search('');
      this.saved.emit({ request: { ...details, auth: { type: 'none' } } });
    }
  }

  confirmRemoval() {
    if (this.mode !== 'confirm' || !this.draft.id) return;
    this.submitted = true;
    this.removed.emit(this.draft.id);
  }

  ngOnDestroy() {
    this.backToList();
    this.query.set('');
  }
}
