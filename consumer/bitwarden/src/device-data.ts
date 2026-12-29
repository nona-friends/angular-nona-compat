import { DeviceResponse } from '@bitwarden/common/auth/abstractions/devices/responses/device.response';
import { DeviceType, DeviceTypeMetadata } from './upstream/common/enums/device-type.enum.js';
import { ListResponse } from './upstream/common/models/response/list.response.js';
import type { DeviceDisplayData } from './upstream/devices/device-management.component.js';
import { sortDevices } from './upstream/devices/utils/device-sort.utils.js';
import { getDeviceLastActivityDateI18nKey } from './upstream/devices/utils/get-device-last-activity-date-i18n-key.func.js';

export type { DeviceDisplayData };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const fields = new Set(['id', 'userId', 'name', 'identifier', 'type', 'creationDate', 'revisionDate',
  'lastActivityDate', 'isTrusted', 'devicePendingAuthRequest', 'encryptedUserKey', 'encryptedPublicKey']);

function check(value: unknown): asserts value {
  if (!value) throw Error('Invalid test device history');
}

function exact(value: unknown, expected: Set<string>): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  const keys = Object.keys(value);
  check(keys.length === expected.size && keys.every(key => expected.has(key)));
}

function date(value: string) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value));
  const result = new Date(value);
  check(Number.isFinite(result.getTime()) && result.toISOString() === value);
  return result;
}

// Accept only the isolated service's one account, platform and untrusted
// devices. Secret-bearing and pending approval responses have no UI here.
function validate(row: DeviceResponse, account: string) {
  check(row.userId === account && typeof row.id === 'string' && uuid.test(row.id) &&
    typeof row.identifier === 'string' && uuid.test(row.identifier) &&
    row.type === DeviceType.LinuxDesktop && row.name === 'LinuxDesktop' &&
    row.isTrusted === false && row.devicePendingAuthRequest === null &&
    row.encryptedUserKey === null && row.encryptedPublicKey === null);
  const firstLogin = date(row.creationDate);
  const lastActivityDate = row.lastActivityDate === null ? null : date(row.lastActivityDate);
  check(date(row.revisionDate) >= (lastActivityDate ?? firstLogin) && (!lastActivityDate || lastActivityDate >= firstLogin));
  return { firstLogin, lastActivityDate };
}

export function deviceHistory(list: unknown, lookup: unknown, account: string, identifier: string,
                              label: (key: string) => string): DeviceDisplayData[] {
  exact(list, new Set(['object', 'data', 'continuationToken']));
  check(list.object === 'list' && list.continuationToken === null &&
    Array.isArray(list.data) && list.data.length > 0 && list.data.length <= 32);
  for (const raw of list.data) exact(raw, fields);
  exact(lookup, fields);
  const devices = new ListResponse(list, DeviceResponse).data;
  const current = new DeviceResponse(lookup);
  validate(current, account);
  check(current.identifier === identifier);
  const seen = new Set([account]);
  const rows = devices.map((row): DeviceDisplayData => {
    const { firstLogin, lastActivityDate } = validate(row, account);
    for (const id of [row.id, row.identifier]) {
      check(!seen.has(id));
      seen.add(id);
    }
    const isCurrentDevice = row.id === current.id;
    check(isCurrentDevice === (row.identifier === identifier));
    if (isCurrentDevice) check(current.creationDate === row.creationDate);
    const metadata = DeviceTypeMetadata[row.type];
    const activity = getDeviceLastActivityDateI18nKey(lastActivityDate);
    return {
      id: row.id, identifier: row.identifier, firstLogin, lastActivityDate, isCurrentDevice,
      creationDate: row.creationDate, isTrusted: false, pendingAuthRequest: null,
      icon: 'bwi-desktop', displayName: label(metadata.category) + ' - ' + metadata.platform,
      loginStatus: isCurrentDevice ? label('currentSession') : '',
      recentlyActiveText: activity ? label(activity) : '',
    };
  });
  check(rows.some(row => row.isCurrentDevice));
  return rows.sort(sortDevices);
}
