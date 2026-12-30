// Only known, public reasons may cross the lobby form boundary.
export function lobbyProblem(operation: 'join' | 'cancel', reason: string): string {
    if (reason === 'Não autenticado') return 'Inicie sessão novamente.'
    if (reason === 'Jogo não encontrado') return 'Esta mesa já não está disponível. Consulte o histórico antes de repetir.'
    if (operation === 'cancel') {
        if (reason === 'Apenas o criador da mesa a pode cancelar') return 'Só o anfitrião pode cancelar a mesa.'
        if (reason === 'Não é possível cancelar um jogo em andamento') return 'Só pode cancelar uma mesa enquanto aguarda jogadores.'
        return 'Cancelamento por confirmar. Consulte a mesa e o histórico antes de repetir.'
    }
    if (reason === 'Saldo insuficiente') return 'Saldo insuficiente para esta entrada. Consulte os créditos disponíveis na carteira.'
    if (reason.startsWith('IDENTITY_REQUIRED:')) return 'Confirme o segundo fator e consulte a aprovação do documento no Perfil.'
    if (reason.startsWith('Limite de ')) return 'Entrada recusada. Consulte o consumo disponível em Segurança e limites.'
    if (reason.startsWith('Um participante deixou de ser elegível')) return 'Esta mesa está indisponível. Escolha outra mesa.'
    if (reason.startsWith('Mesa em atualização')) return 'A mesa está em atualização. Tente novamente.'
    if (reason === 'A equipa selecionada já está cheia') return 'A equipa escolhida está completa. Seleccione outra equipa ou qualquer lugar.'
    if (reason === 'Mesa cheia' || reason === 'Jogo já começou ou terminou' || reason === 'Mesa indisponível. A entrada foi cancelada.') {
        return 'Esta mesa já não aceita entradas. Escolha outra mesa.'
    }
    if (reason === 'Créditos de teste indisponíveis' || reason === 'Novas participações temporariamente indisponíveis.') {
        return 'As novas entradas estão temporariamente suspensas.'
    }
    if (reason.startsWith('Conta não elegível') || reason.startsWith('Participação indisponível.')) {
        return 'Confirme a sua elegibilidade e eventuais pausas em Participação responsável.'
    }
    return 'Entrada por confirmar. Consulte a mesa e o histórico antes de repetir.'
}
