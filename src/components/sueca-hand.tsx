import { Club, Heart, Spade } from 'lucide-react'

/** Decorative hand for the club entrance and the player's home page. */
export function SuecaHand({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 480 360" aria-hidden="true" focusable="false" className={className}>
            <defs>
                <linearGradient id="sueca-paper" x2="0.9" y2="1">
                    <stop stopColor="#fffdf3" />
                    <stop offset="1" stopColor="#eee4c9" />
                </linearGradient>
            </defs>
            <g stroke="#ebcc74" fill="none" opacity=".34">
                <circle cx="240" cy="180" r="172" />
                <circle cx="240" cy="180" r="165" strokeDasharray="1 6" strokeWidth="2" />
            </g>
            {[
                { rank: '7', Suit: Heart, color: '#a6312d', transform: 'translate(131 204) rotate(-23)' },
                { rank: 'K', Suit: Club, color: '#112e25', transform: 'translate(349 204) rotate(23)' },
                { rank: 'A', Suit: Spade, color: '#112e25', transform: 'translate(240 158)' },
            ].map(({ rank, Suit, color, transform }) => (
                <g transform={transform} key={rank} color={color} className="drop-shadow-[0_8px_10px_rgba(0,0,0,.32)]">
                    <rect x="-84" y="-120" width="168" height="240" rx="11" fill="url(#sueca-paper)" stroke="#d3bb81" />
                    <rect x="-78" y="-114" width="156" height="228" rx="7" stroke="#ba985a" fill="none" />
                    {[0, 180].map(rotation => (
                        <g transform={`rotate(${rotation})`} key={rotation}>
                            <text x="-61" y="-83" textAnchor="middle" fill="currentColor" fontFamily="Georgia, serif" fontSize="30" fontWeight="bold">{rank}</text>
                            <Suit x="-70" y="-79" size="18" fill="currentColor" />
                        </g>
                    ))}
                    {rank === '7' ? (
                        [[-37,-70],[37,-70],[0,-35],[-37,0],[37,0],[-37,70],[37,70]].map(([x,y]) =>
                            <Heart key={`${x}-${y}`} x={x-14} y={y-14} size="28" fill="currentColor" />
                        )
                    ) : (
                        <>
                            <path d="M0 -88 55 0 0 88 -55 0Z M0 -75 47 0 0 75 -47 0Z" fill="none" stroke="#bf9950" />
                            <Suit x="-42" y="-42" size="84" fill="currentColor" strokeWidth=".8" />
                            <path d="M0 -21 Q2 -7 13 -4 Q2 -2 0 12 Q-2 -2 -13 -4 Q-2 -7 0 -21Z" fill="#e0bc63" />
                        </>
                    )}
                </g>
            ))}
        </svg>
    )
}
