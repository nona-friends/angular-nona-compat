import { Component, CUSTOM_ELEMENTS_SCHEMA, output, signal } from '@angular/core';
import { DefaultPasswordBoundaries } from '@bitwarden/generator/data/default-password-boundaries';
import { Ascii } from '@bitwarden/generator/engine/data';

declare const process: {
  getBuiltinModule(name: 'node:crypto'): { randomInt(limit: number): number };
};

function parseCount(text: string, range: { min: number; max: number }) {
  if (!/^\d+$/.test(text)) return null;
  const count = Number(text);
  return count >= range.min && count <= range.max ? count : null;
}

type CharacterGroup = { characters: readonly string[]; minimum: number };

function generatePassword(length: number, groups: CharacterGroup[]): string {
  const { randomInt } = process.getBuiltinModule('node:crypto');
  const alphabet = groups.flatMap(group => group.characters);
  const characters: string[] = [];
  for (const group of groups) {
    for (let i = 0; i < group.minimum; i++) {
      characters.push(group.characters[randomInt(group.characters.length)]);
    }
  }
  while (characters.length < length) characters.push(alphabet[randomInt(alphabet.length)]);

  // Shuffle the required characters together with the unrestricted ones.
  for (let i = length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [characters[i], characters[j]] = [characters[j], characters[i]];
  }
  return characters.join('');
}

@Component({
  selector: 'vault-generator',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './generator.html',
})
export class GeneratorComponent {
  readonly generated = output<string>();
  readonly cancelled = output<void>();
  readonly password = signal('');
  readonly revealed = signal(false);
  readonly error = signal('');
  length = '20';
  minNumbers = '1';
  minSymbols = '1';
  uppercase = true;
  lowercase = true;
  numbers = true;
  symbols = true;
  avoidAmbiguous = true;

  ngOnInit() { this.regenerate(); }

  regenerate() {
    this.clear();
    this.error.set('');
    const bounds = DefaultPasswordBoundaries;
    const length = parseCount(this.length, bounds.length);
    if (length === null) {
      this.error.set(`Choose a length from ${bounds.length.min} to ${bounds.length.max}.`);
      return;
    }
    const digits = this.numbers ? parseCount(this.minNumbers, bounds.minDigits) : 0;
    const symbols = this.symbols ? parseCount(this.minSymbols, bounds.minSpecialCharacters) : 0;
    if (digits === null || symbols === null) {
      this.error.set('Enter a whole number from 0 to 9 for each minimum.');
      return;
    }

    const sets = this.avoidAmbiguous ? Ascii.Unmistakable : Ascii.Full;
    const groups: CharacterGroup[] = [];
    if (this.uppercase) groups.push({ characters: sets.Uppercase, minimum: 1 });
    if (this.lowercase) groups.push({ characters: sets.Lowercase, minimum: 1 });
    if (this.numbers) groups.push({ characters: sets.Digit, minimum: digits });
    if (this.symbols) groups.push({ characters: sets.Special, minimum: symbols });
    if (groups.length === 0) {
      this.error.set('Choose at least one character set.');
      return;
    }
    const minimum = groups.reduce((sum, group) => sum + group.minimum, 0);
    if (minimum > length) {
      this.error.set(`These settings need at least ${minimum} characters.`);
      return;
    }

    try {
      this.password.set(generatePassword(length, groups));
    } catch {
      this.error.set('Secure randomness is unavailable. Try again or cancel.');
    }
  }

  apply() {
    const password = this.password();
    if (!password) return;
    this.clear();
    this.generated.emit(password);
  }

  cancel() {
    this.clear();
    this.cancelled.emit();
  }

  private clear() {
    this.revealed.set(false);
    this.password.set('');
  }

  ngOnDestroy() { this.clear(); }
}
