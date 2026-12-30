'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, RotateCcw } from 'lucide-react'
import { CardArt } from '@/features/game/components/card-art'
import { getCardValue, getTrickWinner } from '@/features/game/utils'
import type { Suit } from '@/features/game/types'
import styles from './trick-lesson.module.css'

const suits = { hearts: 'copas', spades: 'espadas', diamonds: 'ouros', clubs: 'paus' }
const ranks: Record<string, string> = { A: 'Ás', K: 'Rei', Q: 'Dama', J: 'Valete' }
const rounds: { trump: Suit; cards: string[]; explain: string }[] = [
    { trump: 'hearts', cards: ['clubs-A', 'clubs-7', 'hearts-2', 'clubs-K'],
        explain: 'O dois de copas é trunfo. Mesmo sem valer pontos, leva o ás, o sete e o rei de paus.' },
    { trump: 'clubs', cards: ['diamonds-K', 'diamonds-7', 'spades-A', 'diamonds-J'],
        explain: 'Ninguém jogou trunfo. O sete é a carta mais forte do naipe de saída, ouros. O ás é de outro naipe.' },
    { trump: 'spades', cards: ['hearts-7', 'spades-6', 'hearts-A', 'spades-J'],
        explain: 'Há dois trunfos em jogo. O valete de espadas vence o seis de espadas e leva a vaza.' },
]

function nameOf(card: string) {
    const [suit, rank] = card.split('-')
    return `${ranks[rank] ?? rank} de ${suits[suit as Suit]}`
}

export function TrickLesson() {
    const [index, setIndex] = useState(0)
    const [choice, setChoice] = useState<string>()
    const [score, setScore] = useState(0)
    const heading = useRef<HTMLHeadingElement>(null)
    const row = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const hand = row.current
        if (!hand || !('IntersectionObserver' in window)) return
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return
            hand.dataset.dealt = 'true'
            observer.disconnect()
        }, { threshold: 0.15 })
        observer.observe(hand)
        return () => observer.disconnect()
    }, [index])
    const { cards, trump, explain } = rounds[index]
    const winner = getTrickWinner(cards.map(card => ({ player_id: card, card })), trump)
    const points = cards.reduce((sum, card) => sum + getCardValue(card), 0)
    const last = index === rounds.length - 1

    function play(card: string) {
        if (choice) return
        setChoice(card)
        if (card === winner) setScore(value => value + 1)
    }
    function next() {
        setChoice(undefined)
        if (last) setScore(0)
        setIndex((index + 1) % rounds.length)
        heading.current?.focus({ preventScroll: true })
    }

    return <div className={styles.board} data-lesson="">
        <div className={styles.top}>
            <span>Vaza {index + 1} de {rounds.length}</span>
            <span>Trunfo <b>{suits[trump]}</b></span>
        </div>
        <h3 ref={heading} tabIndex={-1}>Que carta ganha a vaza?</h3>
        <p>As cartas saíram da esquerda para a direita.</p>
        <div className={styles.cards} key={index} ref={row}>
            {cards.map((card, i) => <button key={card} type="button" aria-label={`${i + 1}. ${nameOf(card)}`}
                data-result={choice ? card === winner ? 'winner' : card === choice ? 'picked' : 'other' : undefined}
                aria-disabled={!!choice} onClick={() => play(card)} tabIndex={choice && card !== choice ? -1 : 0}>
                <span className={styles.face}><CardArt card={card} /></span>
                {choice === winner && card === winner && <span className={styles.spark} aria-hidden="true">♦</span>}
                {choice && card === winner && <span className={styles.points}><Check size={16} aria-hidden /> {points} pts</span>}
            </button>)}
        </div>
        <div className={styles.answer} aria-live="polite" aria-atomic="true">
            {choice ? <div>
                <strong>{choice === winner ? 'Acertaste!' : 'Ganha outra carta.'} {nameOf(winner)} · {points} pontos</strong>
                <p>{explain}</p>
                {last && <p>Acertaste {score} em {rounds.length}.</p>}
            </div> : <p>Escolhe uma carta para veres a resposta.</p>}
        </div>
        {choice && <button className={styles.again} type="button" onClick={next}>
            {last ? <>Repetir desafio <RotateCcw size={16} aria-hidden /></> : <>Próxima vaza <ArrowRight size={17} aria-hidden /></>}
        </button>}
    </div>
}
