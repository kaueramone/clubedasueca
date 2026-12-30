export const REGISTRATION_TERMS_VERSION = '2026-10-11'

export function acceptsRegistrationTerms(value: FormDataEntryValue | null) {
    return value === REGISTRATION_TERMS_VERSION
}

// A public link code is only a hint. The database decides whether it can be attributed.
export function registrationReferralCode(value: unknown): string | undefined {
    return typeof value === 'string' && /^[a-zA-Z0-9_-]{3,64}$/.test(value) ? value.toLowerCase() : undefined
}
