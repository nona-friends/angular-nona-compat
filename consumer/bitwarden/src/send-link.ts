import { AuthType, SendReceiveClient, SendType, type SendView } from '@bitwarden/sdk-internal';
import { testOrigin } from '@bitwarden/sdk-internal/nona-http.js';
import { newId } from './sdk.js';
import { printableEntry, printableText } from './ui-limits.js';

// The fixture's access ID and the SDK's Send key each encode 16 bytes.
// Only two bits of the final unpadded base64url character carry data.
const segment = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const route = '/#/send/';

export function composeSendLink(origin: string, view: SendView): string {
  const { accessId, key } = view;
  if (!origin || origin !== testOrigin() || view.type !== SendType.Text || view.authType !== AuthType.None ||
      view.hasPassword || view.newPassword != null || view.emails?.length || !view.text?.text ||
      view.file != null || view.data != null || typeof accessId !== 'string' || !segment.test(accessId) ||
      typeof key !== 'string' || !(segment.test(key) || /^[A-Za-z0-9+/]{21}[AQgw]==$/.test(key))) {
    throw Error('Invalid test Send');
  }
  // The SDK describes base64 while Desktop also uses unpadded base64url for
  // SendView.key. Emit only the latter, without allocating a key byte array.
  const keyUrl = key.slice(0, 22).replace(/\+/g, '-').replace(/\//g, '_');
  return origin + route + accessId + '/' + keyUrl;
}

export async function receiveSend(raw: string, active: () => boolean):
    Promise<{ name: string; text: string; hidden: boolean }> {
  try {
    const origin = testOrigin();
    if (!origin || !active()) throw Error();
    // Compare the exact spelling before creating a client. URL normalization
    // must not turn userinfo, escaped characters or alternate hosts into a match.
    const prefix = origin + route;
    if (typeof raw !== 'string' || raw.length !== prefix.length + 45 || !raw.startsWith(prefix)) throw Error();
    const [sendId, key] = raw.slice(prefix.length).split('/');
    if (!segment.test(sendId) || !segment.test(key)) throw Error();

    const client = new SendReceiveClient({
      apiUrl: origin + '/api', identityUrl: origin + '/identity',
      userAgent: 'Synthetic desktop fixture', deviceType: 'LinuxDesktop',
      deviceIdentifier: newId(), bitwardenClientVersion: '2026.12.0',
    });
    try {
      const ticket = await client.request_send_access_token({sendId, sendAccessCredentials: undefined});
      if (!active() || testOrigin() !== origin || !ticket.token ||
          !Number.isFinite(ticket.expiresAt) || ticket.expiresAt <= Date.now()) throw Error();
      const response = await client.access_send(ticket.token);
      if (!active() || testOrigin() !== origin || response.id !== sendId || response.type !== SendType.Text ||
          !response.text?.text || response.file != null || response.data != null) throw Error();

      const view = client.decrypt_send_access(key, response);
      if (!active() || view.id !== sendId || view.type !== SendType.Text || view.file != null || view.data != null ||
          !view.name || !printableEntry(view.name) || !view.text?.text ||
          !printableText(view.text.text) || typeof view.text.hidden !== 'boolean' ||
          view.text.hidden !== response.text.hidden) throw Error();
      return {name: view.name, text: view.text.text, hidden: view.text.hidden};
    } finally {
      client.free();
    }
  } catch {
    // Keep SDK errors, including any server-supplied detail, out of the UI.
    throw Error('Cannot open this test Send');
  }
}
