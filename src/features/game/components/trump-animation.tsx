import { memo } from 'react'
import { cardLabel } from '../table-state'
import styles from '../game-table.module.css'
import { CardArt } from './card-art'

interface TrumpAnimationProps {
    trumpCard: string
}

export const TrumpAnimation = memo(function TrumpAnimation({ trumpCard }: TrumpAnimationProps) {
    return (
        <div className={styles.trumpIntro} role="status">
            <div><CardArt card={trumpCard} /></div>
            <span>Trunfo · {cardLabel(trumpCard)}</span>
        </div>
    )
})
