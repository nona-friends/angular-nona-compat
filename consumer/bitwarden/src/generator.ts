import { Component, CUSTOM_ELEMENTS_SCHEMA, inject, output, signal } from '@angular/core';
import { EFFLongWordList } from '@bitwarden/common/platform/misc/wordlist';
import { DefaultPassphraseBoundaries } from '@bitwarden/generator/data/default-passphrase-boundaries';
import { DefaultPasswordBoundaries } from '@bitwarden/generator/data/default-password-boundaries';
import { SdkRandomNumberClient, type PassphraseGeneratorRequest, type PasswordGeneratorRequest } from '@bitwarden/sdk-internal';
import { generateAlias, type AliasMode } from './generator-alias.js';
import { GeneratorHistory } from './generator-history.js';
import { GeneratorHistoryView } from './generator-history-view.js';
import { withGenerator } from './sdk.js';

type GeneratorMode = 'password' | 'passphrase' | 'username';

function parseCount(text: string, range: { min: number; max: number }) {
  if (!/^\d+$/.test(text)) return null;
  const count = Number(text);
  return count >= range.min && count <= range.max ? count : null;
}

// GeneratorClient has no username method. Match the desktop word option using
// the pinned client's EFF list and the SDK's inclusive random range API.
function generateUsername(capitalize: boolean, includeDigits: boolean): string {
  const random = new SdkRandomNumberClient();
  try {
    let word = EFFLongWordList[random.gen_range(0, EFFLongWordList.length - 1)];
    if (capitalize) word = word.charAt(0).toUpperCase() + word.slice(1);
    if (includeDigits) {
      for (let i = 0; i < 4; i++) word += random.gen_range(0, 9);
    }
    return word;
  } finally {
    random.free();
  }
}

@Component({
  selector: 'vault-generator',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [GeneratorHistoryView],
  templateUrl: './generator.html',
})
export class GeneratorComponent {
  private readonly history = inject(GeneratorHistory).session();
  readonly viewingHistory = signal(false);
  readonly generated = output<string>();
  readonly usernameGenerated = output<string>();
  readonly cancelled = output<void>();
  readonly value = signal('');
  readonly revealed = signal(false);
  readonly error = signal('');
  mode: GeneratorMode = 'password';
  length = '20';
  minNumbers = '1';
  minSymbols = '1';
  uppercase = true;
  lowercase = true;
  numbers = true;
  symbols = true;
  avoidAmbiguous = true;
  words = '6';
  separator = '-';
  capitalizeWords = false;
  includeNumber = false;
  capitalizeUsername = false;
  includeDigits = true;
  usernameMode: 'word' | AliasMode = 'word';
  baseEmail = 'inbox@example.invalid';
  useWebsite = false;
  website = 'shop.example.invalid';

  ngOnInit() { this.regenerate(); }

  selectMode(mode: GeneratorMode) {
    this.mode = mode;
    this.regenerate();
  }

  private passwordRequest(): PasswordGeneratorRequest | string {
    const bounds = DefaultPasswordBoundaries;
    const length = parseCount(this.length, bounds.length);
    if (length === null) {
      return `Choose a length from ${bounds.length.min} to ${bounds.length.max}.`;
    }
    const digits = this.numbers ? parseCount(this.minNumbers, bounds.minDigits) : 0;
    const symbols = this.symbols ? parseCount(this.minSymbols, bounds.minSpecialCharacters) : 0;
    if (digits === null || symbols === null) {
      return 'Enter a whole number from 0 to 9 for each minimum.';
    }
    if (!this.uppercase && !this.lowercase && !this.numbers && !this.symbols) {
      return 'Choose at least one character set.';
    }
    const minimum = Number(this.uppercase) + Number(this.lowercase) + digits + symbols;
    if (minimum > length) return `These settings need at least ${minimum} characters.`;

    return {
      length,
      uppercase: this.uppercase,
      lowercase: this.lowercase,
      numbers: this.numbers,
      special: this.symbols,
      avoidAmbiguous: this.avoidAmbiguous,
      minUppercase: this.uppercase ? 1 : undefined,
      minLowercase: this.lowercase ? 1 : undefined,
      minNumber: digits || undefined,
      minSpecial: symbols || undefined,
    };
  }

  private passphraseRequest(): PassphraseGeneratorRequest | string {
    const bounds = DefaultPassphraseBoundaries.numWords;
    const numWords = parseCount(this.words, bounds);
    if (numWords === null) return `Choose between ${bounds.min} and ${bounds.max} words.`;
    if (Array.from(this.separator).length !== 1) return 'Enter a single separator character.';
    return {
      numWords,
      wordSeparator: this.separator,
      capitalize: this.capitalizeWords,
      includeNumber: this.includeNumber,
    };
  }

  openHistory() {
    this.revealed.set(false);
    this.viewingHistory.set(true);
  }

  regenerate() {
    if (this.viewingHistory()) return;
    this.generate();
    const value = this.value();
    if (!value) return;
    const algorithm = this.mode !== 'username' ? this.mode :
      this.usernameMode === 'word' ? 'username' : this.usernameMode === 'plus' ? 'subaddress' : 'catchall';
    try { this.history.track(value, algorithm); }
    catch { this.error.set('Generated value was not added to history. Reopen the profile.'); }
  }

  private generate() {
    this.clear();
    this.error.set('');
    try {
      if (this.mode === 'username') {
        if (this.usernameMode === 'word') {
          this.value.set(generateUsername(this.capitalizeUsername, this.includeDigits));
        } else {
          const alias = generateAlias(this.usernameMode, this.baseEmail, this.useWebsite ? this.website : null);
          if ('error' in alias) this.error.set(alias.error);
          else this.value.set(alias.value);
        }
        return;
      }
      const request = this.mode === 'password' ? this.passwordRequest() : this.passphraseRequest();
      if (typeof request === 'string') {
        this.error.set(request);
        return;
      }
      this.value.set(withGenerator(client =>
        'numWords' in request ? client.passphrase(request) : client.password(request)));
    } catch {
      this.error.set(`The SDK could not generate a ${this.mode}. Try again or cancel.`);
    }
  }

  apply() {
    if (this.viewingHistory()) return;
    const value = this.value();
    if (!value) return;
    this.clear();
    if (this.mode === 'username') this.usernameGenerated.emit(value);
    else this.generated.emit(value);
  }

  cancel() {
    if (this.viewingHistory()) return;
    this.clear();
    this.cancelled.emit();
  }

  private clear() {
    this.revealed.set(false);
    this.value.set('');
  }

  ngOnDestroy() {
    this.clear();
    this.baseEmail = '';
    this.website = '';
  }
}
