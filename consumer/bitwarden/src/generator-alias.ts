import { EmailCalculator } from '@bitwarden/generator/engine/email-calculator';
import { SdkRandomNumberClient } from '@bitwarden/sdk-internal';

const calculator = new EmailCalculator();
const domain = 'example.invalid';

// Desktop's EmailRandomizer uses eight characters from SdkRandomizer.chars.
// The native SDK is already initialized and the handle belongs to this call.
function randomTag() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz1234567890';
  const random = new SdkRandomNumberClient();
  try {
    let tag = '';
    for (let i = 0; i < 8; i++) tag += alphabet[random.gen_range(0, alphabet.length - 1)];
    return tag;
  } finally {
    random.free();
  }
}

export type AliasMode = 'plus' | 'catchall';

// Accept only synthetic addresses and bare hostnames. No URI lookup, account
// data, provider configuration or forwarding service is involved.
export function generateAlias(mode: AliasMode, email: string, website: string | null):
    { value: string } | { error: string } {
  if (mode === 'plus') {
    const address = email.trim();
    const local = address.slice(0, -(domain.length + 1));
    if (!address.endsWith('@' + domain) || local.length > 56 ||
        !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*(?:\+[a-z0-9_-]+)?$/.test(local)) {
      return { error: 'Enter a test address such as inbox@example.invalid or inbox+tag@example.invalid.' };
    }
    // Desktop extends an existing tag without inserting another plus sign.
    if (local.length + (local.includes('+') ? 8 : 9) > 64) {
      return { error: 'Shorten the address to leave room for the generated tag.' };
    }
    const value = calculator.appendToSubaddress(randomTag(), address);
    if (value === address) throw Error('The test address was not extended');
    return { value };
  }

  const host = website?.trim().toLowerCase();
  if (host !== undefined && (host.length > 64 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*example\.invalid$/.test(host))) {
    return { error: 'Enter a test hostname such as shop.example.invalid, without a URL or path.' };
  }
  const value = calculator.concatenate(host ?? randomTag(), domain);
  if (!value) throw Error('The test address could not be generated');
  return { value };
}
