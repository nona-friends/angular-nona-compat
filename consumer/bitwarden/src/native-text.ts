// Nona v0.38.0 counts entry/password text in Unicode code points and
// textview text in UTF-16 code units. Refuse lossy transfers to GTK.
export function fits(text: string, multiline: boolean): boolean {
  if (typeof text !== 'string' || text.length > (multiline ? 65535 : 2048)) return false;
  let points = 0;
  for (let i = 0; i < text.length;) {
    const code = text.codePointAt(i)!;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) return false;
    if (!multiline && ++points > 1024) return false;
    i += code > 0xffff ? 2 : 1;
  }
  return true;
}

export function printableEntry(text: string): boolean {
  return fits(text, false);
}

// GTK can deliver a truncated prefix at its native entry limit. Reject a
// full buffer when setting a new password, including on a pasted value.
export function validReplacement(text: string): boolean {
  if (!printableEntry(text)) return false;
  const length = Array.from(text).length;
  return length >= 12 && length < 1024;
}

export function printableText(text: string): boolean {
  return fits(text, true);
}
