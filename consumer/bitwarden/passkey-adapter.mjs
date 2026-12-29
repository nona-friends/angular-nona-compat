// Apply only to the pinned Desktop checkout. All five HTML templates are
// compiled as written. Scope the three response components to a request.
// The alternate Electron window reset and router path cannot run here.
export const passkeyViews = ['modal-page', 'modal-header', 'credential-not-found', 'excluded-ciphers', 'rp-id-not-allowed']

export function nativePasskeySource(file, original) {
  const name = passkeyViews.find(view => file === 'upstream/passkeys/fido2-' + view + '.component.ts')
  const fail = () => { throw Error('Review Desktop passkey view ' + file) }
  if (!name || !original.includes('templateUrl: "fido2-' + name + '.component.html"')) fail()
  if (name === 'modal-page') return original
  const note = '// Bitwarden GPL-3.0. Modified for Nona on 2026-12-27. Scoped request and native controls.\n'
  const component = original.indexOf('@Component({')
  if (component < 0) fail()
  const definition = original.slice(component)
  if (name === 'modal-header') {
    const logo = 'flagEnabled("prereleaseBuild") ? BitwardenLogoBeta : BitwardenLogo'
    if (!definition.includes(logo) || !definition.includes('readonly closeModal = output<void>();')) fail()
    return note +
      'import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";\n' +
      'import { I18nPipe } from "@bitwarden/ui-common";\n' +
      'import { BitIconButtonComponent, SvgComponent } from "../../passkey-controls.js";\n' +
      definition.replace(', TypographyModule]', ']').replace(logo, '"Bitwarden"')
  }

  const blocked = name === 'rp-id-not-allowed'
  const icon = blocked ? 'AccountWarning' : 'NoResults'
  const first = definition.indexOf('  private readonly desktopSettingsService = inject(')
  const session = 'readonly session = this.fido2UserInterfaceService.getCurrentSession();'
  const binding = definition.indexOf(session)
  const fallback = definition.indexOf(' else {\n      // There is no session to hand this off to')
  if (first < 0 || binding < first || fallback < binding ||
      !definition.includes('await this.closeModal();') ||
      !definition.includes('await this.router.navigate(["/"]);') ||
      !definition.includes('Icons = { ' + icon + ' };')) fail()
  return note +
    'import { ChangeDetectionStrategy, Component, OnDestroy, inject } from "@angular/core";\n' +
    'import { I18nPipe } from "@bitwarden/ui-common";\n' +
    'import { ClosePasskey, StatusLockupComponent, SvgComponent' + (blocked ? ', SectionComponent' : '') +
      ' } from "../../passkey-controls.js";\n' +
    'import { PasskeyRequest } from "../../passkey-request.js";\n' +
    'import { Fido2ModalHeaderComponent } from "./fido2-modal-header.component.js";\n' +
    (blocked ? '' : 'import { Fido2ModalPageComponent } from "./fido2-modal-page.component.js";\n') +
    definition.slice(0, first).replace('    CommonModule,\n', '').replace('    RouterModule,\n', '')
      .replace('    ButtonModule,', '    ClosePasskey,') +
    '  readonly session = inject(PasskeyRequest);\n' +
    definition.slice(binding + session.length, fallback)
      .replace('Icons = { ' + icon + ' };', 'Icons = { ' + icon + ': "' + (blocked ? '!' : '∅') + '" };') +
    '\n  }\n}\n'
}
