import { memo } from 'react'
import type { Rank, Suit } from '../types'
import styles from '../game-table.module.css'

// Draw in one coordinate system so even the smallest cards have crisp indices.
const shapes: Record<Suit, string> = {
    hearts: 'M0 10C-2 7-10 2-10-4C-10-10-3-12 0-6C3-12 10-10 10-4C10 2 2 7 0 10Z',
    diamonds: 'M0-11 9 0 0 11-9 0Z',
    clubs: 'M-1 5C-9 12-15-3-5-3A5.6 5.6 0 1 1 5-3C15-3 9 12 1 5Q1 8 5 10H-5Q-1 8-1 5Z',
    spades: 'M0-11C-3-7-10-3-10 2C-10 8-4 9-1 5Q-1 8-5 10H5Q1 8 1 5C4 9 10 8 10 2C10-3 3-7 0-11Z',
}

const pairs = [[23, 30], [47, 30], [23, 70], [47, 70]]
const six = [...pairs, [23, 50], [47, 50]]
const pips: Partial<Record<Rank, number[][]>> = {
    '2': [[35, 28], [35, 72]],
    '3': [[35, 28], [35, 50], [35, 72]],
    '4': pairs,
    '5': [...pairs, [35, 50]],
    '6': six,
    '7': [...six, [35, 40]],
}

function Face({ card }: { card: string }) {
    const [suit, rank] = card.split('-') as [Suit, Rank]
    const shape = shapes[suit]
    const index = <g>
        <text x="12" y="20" textAnchor="middle" fontFamily="Georgia, serif" fontSize="21" fontWeight="bold">{rank}</text>
        <path transform="translate(58 13) scale(.78)" d={shape} />
    </g>
    return <g fill={suit === 'hearts' || suit === 'diamonds' ? '#ba2334' : '#102839'}>
        {index}
        <g transform="rotate(180 35 50)">{index}</g>
        {pips[rank]?.map(([x, y]) => (
            <path key={`${x}-${y}`} transform={`translate(${x} ${y}) scale(${y > 50 ? -.65 : .65})`} d={shape} />
        ))}
        {rank === 'A' && <>
            <circle cx="35" cy="50" r="22" fill="none" stroke="#b18642" strokeDasharray="1 2" strokeWidth="2" />
            <path transform="translate(35 50) scale(1.7)" d={shape} />
        </>}
        {['K', 'Q', 'J'].includes(rank) && <>
            <path d="M35 20 56 39V61L35 80 14 61V39Z" stroke="#ba8c41" strokeWidth="1.5" />
            <path d="M35 24 53 40V60L35 76 17 60V40Z" fill="none" stroke="#f8cf78" strokeWidth=".7" />
            <path fill="#ffda85" d={rank === 'K' ? 'M20 39 29 45 35 32 41 45 50 39 46 51H24Z'
                : rank === 'Q' ? 'M21 39Q27 51 35 33Q43 51 49 39L45 51H25Z'
                : 'M23 50Q26 39 45 33C44 42 39 49 32 48L42 38 29 48V51Z'} />
            <path d="M25 54H45" stroke="#ffda85" strokeWidth="2" />
            <path transform="translate(35 63) scale(.58)" fill="#fffdf3" d={shape} />
        </>}
    </g>
}

export const CardArt = memo(function CardArt({ card, back = false, label = '' }: { card?: string; back?: boolean; label?: string }) {
    return (
        <span className={styles.cardArt} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={!label}>
            <svg viewBox="0 0 70 100" width="100%" height="100%" aria-hidden="true" focusable="false">
                {back || !card ? <g stroke="#eac783" strokeWidth="2" fill="#163854">
                    <rect x="4" y="4" width="62" height="92" rx="4" />
                    <path d="M35 10 60 50 35 90 10 50ZM35 19 54 50 35 81 16 50Z" />
                    <path transform="translate(35 50)" fill="#eac783" d={shapes.spades} />
                </g> : <Face card={card} />}
            </svg>
        </span>
    )
})
