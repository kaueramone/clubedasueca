import { cardLabel, lastTrick, type TableState } from '../table-state'
import { getCardSuit } from '../utils'
import styles from '../game-table.module.css'

const symbols = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' }

export function LastTrick({ state }: { state: TableState }) {
    const trick = lastTrick(state)
    if (!trick) return null
    return (
        <section className={styles.previous} role="status" aria-atomic="true" aria-label="Última vaza">
            <span>Vaza {trick.number}</span>
            <ol>
                {trick.plays.map(({ player, card }, i) => {
                    const suit = getCardSuit(card)
                    const winning = card === trick.winningCard
                    const description = `${i + 1}. ${player?.profiles.username} jogou ${cardLabel(card)}${winning ? ', carta vencedora' : ''}`
                    return <li key={card} title={description} data-winner={winning} data-suit={suit}>
                        <span className="sr-only">{description}</span>
                        <span aria-hidden="true">{card.split('-')[1]}{symbols[suit]}</span>
                    </li>
                })}
            </ol>
            <strong>{trick.winner.profiles.username}</strong>
            <span>+{trick.points}</span>
        </section>
    )
}
