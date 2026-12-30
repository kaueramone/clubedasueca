import { DepositPageClient } from './deposit-client'
import { creditAccess } from '../credit-access'
import { CreditNotice } from '../credit-notice'
import Link from 'next/link'

export default async function DepositPage() {
    const access = await creditAccess()
    if (access.available) return <DepositPageClient maximum={access.maximum} />
    return <section className="max-w-md mx-auto space-y-4">
        <h1 className="text-2xl font-bold">Créditos de teste</h1>
        <CreditNotice {...access} />
        <Link className="inline-block underline" href="/dashboard/wallet">Voltar à carteira</Link>
    </section>
}
