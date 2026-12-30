'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { ClubPhoto } from './club/club-photo'
import styles from './age-gate.module.css'

type Decision = 'adult-v1' | 'minor-v1' | ''

/** Browser declaration only; registration age checks remain authoritative. */
export function AgeGate({ initialDecision, children }: { initialDecision: Decision; children: React.ReactNode }) {
    const [decision, setDecision] = useState<Decision>(initialDecision)
    const dialog = useRef<HTMLDialogElement>(null)
    const pathname = usePathname()
    const blocked = decision !== 'adult-v1' && !pathname.startsWith('/p/')

    useEffect(() => {
        const element = dialog.current
        if (blocked && element && !element.matches(':modal')) {
            element.removeAttribute('open')
            element.showModal()
        }
        if (blocked && decision === 'minor-v1') element?.focus()
        const previous = document.body.style.overflow
        if (blocked) document.body.style.overflow = 'hidden'
        return () => { document.body.style.overflow = previous }
    }, [blocked, decision])

    function choose(value: Decision) {
        const lifetime = value === 'adult-v1' ? '; Max-Age=2592000' : ''
        document.cookie = `sueca_age_v1=${value}; Path=/; SameSite=Lax${lifetime}${location.protocol === 'https:' ? '; Secure' : ''}`
        setDecision(value)
    }

    return <>
        <div hidden={blocked} inert={blocked}>{children}</div>
        {blocked && <div className={styles.shade}>
            <dialog ref={dialog} open tabIndex={-1} aria-labelledby="age-title" aria-describedby="age-description"
                onCancel={event => event.preventDefault()} className={styles.dialog}>
                <div className={styles.frame}>
                    <div className={styles.photo} aria-hidden="true">
                        {decision !== 'minor-v1' && <ClubPhoto />}
                    </div>
                    <div className={styles.copy}>
                        <Image unoptimized src="/images/clubedasueca-fundoescuro-ext.png" width={166} height={59} alt="Clube da Sueca" />
                        <div className={styles.country}><span>18+</span> Moçambique</div>
                        <h1 id="age-title">{decision === 'minor-v1' ? 'Acesso reservado a maiores de 18 anos' : 'Tens 18 anos ou mais?'}</h1>
                        <p id="age-description">O Clube da Sueca é para maiores de 18 anos. Jogamos com créditos fictícios, sem dinheiro real nem levantamentos.</p>
                        {decision !== 'minor-v1' ? <div className={styles.choices}>
                            <button autoFocus onClick={() => choose('adult-v1')}>Tenho 18 anos ou mais</button>
                            <button onClick={() => choose('minor-v1')}>Tenho menos de 18 anos</button>
                        </div> : <p className={styles.blocked} role="status">Não podes aceder aos jogos ou criar uma conta. Podes consultar as informações abaixo.</p>}
                        <nav aria-label="Informações públicas">
                            <Link href="/p/termos">Termos</Link><Link href="/p/privacidade">Privacidade</Link><Link href="/p/contactos">Contactos</Link>
                        </nav>
                        <noscript><p>Activa JavaScript para confirmar a idade. As informações públicas continuam disponíveis.</p></noscript>
                    </div>
                </div>
            </dialog>
        </div>}
    </>
}
