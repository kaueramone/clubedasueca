import { WalletOverview } from '@/components/dashboard/wallet-overview'
import { creditAccess } from './credit-access'
import { CreditNotice } from './credit-notice'

export default async function WalletPage() {
    const access = await creditAccess()
    return (
        <div className="mx-auto max-w-2xl space-y-6">
            <h1 className="font-serif text-3xl font-bold">A minha carteira</h1>
            {!access.available && <CreditNotice {...access} />}
            <WalletOverview allowCredits={access.available} />
        </div>
    )
}
