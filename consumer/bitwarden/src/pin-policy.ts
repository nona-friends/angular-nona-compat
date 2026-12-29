import { printableEntry } from './ui-limits.js';

// Use the same Unicode code-point unit as the native single-line entry.
export function pinLength(value: string) {
  return Array.from(value).length;
}

export function validPin(value: string) {
  return printableEntry(value) && value.trim().length > 0 && pinLength(value) >= 4;
}
