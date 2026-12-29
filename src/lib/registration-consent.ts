export const REGISTRATION_TERMS_VERSION = '2026-10-11'

export function acceptsRegistrationTerms(value: FormDataEntryValue | null) {
    return value === REGISTRATION_TERMS_VERSION
}
