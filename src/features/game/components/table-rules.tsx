import { useRef } from 'react'
import { TURN_SECONDS } from '../table-state'
import styles from '../game-table.module.css'

export function TableRules({ training }: { training: boolean }) {
    const dialog = useRef<HTMLDialogElement>(null)
    return <>
        <button type="button" className={styles.rulesButton} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
            Regras
        </button>
        <dialog ref={dialog} className={styles.rules} aria-labelledby="rules-title">
            <h2 id="rules-title">{training ? 'Treino com três bots' : 'Sueca online'}</h2>
            <strong>O relógio continua enquanto lês.</strong>
            <div tabIndex={0} role="region" aria-label="Como se joga">
            <p>Cada jogador recebe dez cartas. A décima carta da distribuição define o trunfo. A posição 1 abre a primeira vaza. O parceiro senta-se em frente.</p>
            <p>Segue o naipe de saída se puderes. Caso contrário, podes jogar qualquer carta. O trunfo mais alto ganha. Sem trunfos, vence a carta mais forte do naipe de saída. Quem ganha abre a vaza seguinte.</p>
            <p>Por ordem de força, o ás vale 11 pontos, o 7 vale 10, o rei 4, o valete 3 e a dama 2. Seguem-se 6, 5, 4, 3 e 2, que valem zero. Após dez vazas, vence a equipa com mais de 60 pontos. A 60–60 há empate.</p>
            <p>Tens {TURN_SECONDS} segundos por turno. Se o tempo acabar, joga-se a carta permitida com menos pontos. Em caso de igualdade, a prioridade é paus, ouros, copas e espadas. No mesmo naipe sai a carta mais baixa.</p>
            <p>{training ? 'O jogo e o baralhamento decorrem neste dispositivo, sem afetar a carteira. A partida fica guardada neste navegador se o armazenamento estiver disponível.' : 'O servidor baralha, valida as jogadas e controla o tempo. Voltar à mesa não reinicia o prazo. Só se usam créditos de teste.'}</p>
            </div>
            <form method="dialog"><button>Voltar à mesa</button></form>
        </dialog>
    </>
}
