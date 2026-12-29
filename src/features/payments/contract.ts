/** Future contract only: no provider, persistence, credentials or monetary ledger. */
export type PaymentRequest = { orderId: string; userId: string; minorUnits: number; currency: 'MZN'; idempotencyKey: string }
export type PaymentEvent = { providerEventId: string; orderId: string; status: 'pending' | 'confirmed' | 'failed' | 'cancelled'; minorUnits: number; currency: 'MZN' }
export interface PaymentProvider {
    createDeposit(request: PaymentRequest): Promise<never>
    validateNotification(rawBody: string, signature: string): Promise<never>
    validateTransaction(orderId: string): Promise<never>
    requestWithdrawal(request: PaymentRequest): Promise<never>
    reconcile(from: string, to: string): Promise<never>
    cancel(orderId: string, idempotencyKey: string): Promise<never>
    refund(request: PaymentRequest): Promise<never>
}
async function unavailable(): Promise<never> {
    throw new Error('Pagamentos reais indisponíveis. Esta versão não inclui prestador nem carteira monetária.')
}
export const disabledPaymentProvider: PaymentProvider = Object.freeze({
    createDeposit: unavailable, validateNotification: unavailable, validateTransaction: unavailable,
    requestWithdrawal: unavailable, reconcile: unavailable, cancel: unavailable, refund: unavailable,
})
