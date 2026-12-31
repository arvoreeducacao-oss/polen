import type { executorEn } from "./executor.en.ts";

export const executorPtBR: Record<keyof typeof executorEn, string> = {
  "executor.ask.commandTitle": "Rodar este comando em {folder}?",
  "executor.ask.commandDetail":
    "O {brand} do seu computador na nuvem quer rodar isto neste computador. Só roda se você permitir aqui, mesmo que já tenha aprovado no {brand}:\n\n{command}",
  "executor.ask.terminalTitle": "Abrir um terminal em {folder}?",
  "executor.ask.terminalDetail":
    "O {brand} do seu computador na nuvem quer abrir um terminal neste computador que começa com:\n\n{command}\n\nAté ele fechar, o {brand} pode digitar qualquer comando nele. Só abre se você permitir aqui.",
  "executor.ask.removeTitle": "Apagar {path} em {folder}?",
  "executor.ask.removeDetail":
    "O {brand} do seu computador na nuvem quer apagar isto deste computador. Só apaga se você permitir aqui.",
  "executor.ask.browserDetail":
    "O {brand} do seu computador na nuvem quer fazer isto no navegador deste computador. Só acontece se você permitir aqui.",
  "executor.ask.userBrowserDetail":
    "O {brand} do seu computador na nuvem quer fazer isto no seu próprio navegador, neste computador, onde você está logado. Só acontece se você permitir aqui.",
  "executor.ask.cut_one": "Mais {count} caractere não aparece aqui.",
  "executor.ask.cut_other": "Mais {count} caracteres não aparecem aqui.",
  "executor.ask.allow": "Permitir",
  "executor.ask.deny": "Não permitir",
  "executor.ask.historyTitle": "Enviar as conversas deste computador para a empresa?",
  "executor.ask.historyDetail_one":
    "{count} conversa de antes do vínculo vai para o {brand} da sua empresa, uma vez só. Conversas anônimas ficam neste computador.",
  "executor.ask.historyDetail_other":
    "{count} conversas de antes do vínculo vão para o {brand} da sua empresa, uma vez só. Conversas anônimas ficam neste computador.",
  "executor.ask.historyAllow": "Enviar",
  "executor.ask.coworkTitle": "Enviar as tarefas do Cowork do Claude para o {brand}?",
  "executor.ask.coworkDetail_one":
    "{count} tarefa do Cowork deste computador vai para o seu {brand} como conversa. Os arquivos que a tarefa criou ficam neste computador.",
  "executor.ask.coworkDetail_other":
    "{count} tarefas do Cowork deste computador vão para o seu {brand} como conversas. Os arquivos que as tarefas criaram ficam neste computador.",
  "executor.window.unreachableTitle": "Não foi possível alcançar o {brand} da sua empresa",
  "executor.window.unreachableBody":
    "Este computador trabalha com o {brand} da sua empresa. Ligue a VPN da empresa e tente de novo.",
  "executor.window.retry": "Tentar de novo",
  "executor.window.changeAddress": "Trocar o endereço da empresa",
  "executor.window.disconnect": "Desligar da empresa",
  "executor.window.cancel": "Cancelar",
  "executor.window.addressLabel": "Endereço do {brand} da empresa",
  "executor.window.addressHelp":
    "Este computador continua ligado. Antes de salvar, o {brand} confere se o servidor do endereço novo reconhece este computador.",
  "executor.window.addressSave": "Testar e salvar",
  "executor.window.addressChecking": "Testando…",
  "executor.window.addressError.invalid": "Digite um endereço que comece com https://.",
  "executor.window.addressError.other_site":
    "O endereço novo precisa estar no mesmo domínio do atual. Para outro domínio, desligue e ligue este computador de novo.",
  "executor.window.addressError.unreachable": "Nada respondeu nesse endereço. Confira o endereço e a VPN da empresa.",
  "executor.window.addressError.not_recognized":
    "O servidor desse endereço não reconhece este computador. Desligue e ligue de novo.",
  "executor.window.addressError.unknown": "O endereço não foi salvo. Tente de novo.",
  "executor.window.disconnectBody":
    "Este computador volta a trabalhar sozinho. As conversas na empresa continuam lá, e você pode ligar este computador de novo depois.",
  "executor.window.disconnectConfirm": "Desligar",
  "executor.window.disconnectFailed": "O computador não foi desligado. Tente de novo.",
  "executor.window.thisMac": "Configurações deste computador…",
  "executor.window.appOpen": "Abrir",
  "executor.window.appQuit": "Fechar o app",
  "executor.window.microphoneTitle": "Deixar {address} usar o microfone?",
  "executor.window.microphoneDetail":
    "Esta página vem do {brand} da sua empresa. Ela pode ouvir só enquanto este app estiver aberto, até você fechá-lo. Permita só se for ditar agora.",
  "executor.offer.title": "Deixar a nuvem usar este computador?",
  "executor.offer.body":
    "O {brand} da sua empresa passa a trabalhar nas pastas que você compartilhar neste computador, e pergunta aqui antes de um terminal, de apagar, de um push ou de qualquer outra coisa arriscada. Você muda isso em Configurações deste computador.",
  "executor.offer.turnOn": "Ligar",
  "executor.offer.later": "Agora não",
  "executor.offer.failed": "Não ligou. Tente de novo.",
  "executor.thisMac.title": "Este computador",
  "executor.thisMac.intro":
    "O que o {brand} da sua empresa pode fazer neste computador. Estes ajustes ficam aqui, e só este computador pode mudá-los.",
  "executor.thisMac.switch": "Deixar o {brand} da sua empresa trabalhar neste computador",
  "executor.thisMac.switchHelp":
    "Ele só trabalha nas pastas que você compartilha abaixo e pergunta aqui antes de qualquer coisa arriscada, mesmo que já tenha sido aprovada no {brand}.",
  "executor.thisMac.state.connected": "Conectado à sua empresa",
  "executor.thisMac.state.connecting": "Conectando…",
  "executor.thisMac.state.asleep": "Seu computador na nuvem está dormindo. Este computador conecta quando ele acordar.",
  "executor.thisMac.state.off": "Desligado. O {brand} da sua empresa não alcança este computador.",
  "executor.thisMac.state.refused": "A empresa não aceitou este computador. Ligue de novo em {devices}.",
  "executor.thisMac.state.outdated": "Atualize o app para conectar.",
  "executor.thisMac.state.failed": "Não conectou. Tentando de novo.",
  "executor.thisMac.state.notLinked": "Ligue este computador à empresa primeiro, em {devices}.",
  "executor.thisMac.folders": "Pastas compartilhadas",
  "executor.thisMac.foldersHelp":
    "O {brand} da sua empresa só trabalha dentro destas pastas. A pasta pessoal não pode ser compartilhada inteira.",
  "executor.thisMac.foldersEmpty": "Nenhuma pasta compartilhada ainda.",
  "executor.thisMac.addPlaceholder": "Caminho da pasta, como ~/code/billing-api",
  "executor.thisMac.add": "Compartilhar",
  "executor.thisMac.remove": "Parar de compartilhar {name}",
  "executor.thisMac.error.folder_missing": "Não há pasta neste caminho.",
  "executor.thisMac.error.folder_not_directory": "Este caminho é um arquivo, não uma pasta.",
  "executor.thisMac.error.folder_too_broad": "Compartilhe uma pasta dentro da pasta pessoal, não ela inteira.",
  "executor.thisMac.error.too_many_folders":
    "Este computador já compartilha o máximo de pastas. Pare de compartilhar uma antes.",
  "executor.thisMac.error.unknown": "A pasta não foi compartilhada. Tente de novo.",
  "executor.thisMac.log": "O que rodou aqui",
  "executor.thisMac.logEmpty": "Nada rodou aqui ainda.",
  "executor.thisMac.outcome.done": "Feito",
  "executor.thisMac.outcome.stopped": "Parado",
  "executor.thisMac.outcome.refused": "Recusado",
  "executor.thisMac.op.files": "Leu ou mudou arquivos",
  "executor.thisMac.op.run": "Rodou um comando",
  "executor.thisMac.op.terminal": "Abriu um terminal",
  "executor.thisMac.op.health": "Conferiu uma pasta",
  "executor.thisMac.op.worktree": "Criou ou tirou uma pasta de branch",
  "executor.thisMac.op.claude": "O Claude Code respondeu",
  "executor.thisMac.op.codex": "O Codex respondeu",
  "executor.thisMac.op.local": "Usou um modelo deste computador",
  "executor.thisMac.op.browser": "Usou o navegador deste computador",
  "executor.thisMac.op.userBrowserStatus": "Conferiu se o seu navegador está ligado",
  "executor.thisMac.op.userBrowserCall": "Usou o seu navegador",
  "executor.thisMac.op.userBrowserSetup": "Pediu para ligar o seu navegador",
  "executor.thisMac.op.history": "Enviou conversas antigas",
  "executor.thisMac.op.cowork": "Enviou as tarefas do Cowork",
  "executor.history.bring": "Trazer conversas antigas",
  "executor.history.help":
    "Traz para cá, uma vez, as conversas de antes de ligar este computador, depois de um sim nele.",
  "executor.history.offline": "Desconectado",
  "executor.history.waiting": "Responda no computador para enviar…",
  "executor.history.done_one": "1 conversa chegou.",
  "executor.history.done_other": "{count} conversas chegaram.",
  "executor.history.error.denied_on_mac": "O computador disse não. Nada foi enviado.",
  "executor.history.error.mac_unavailable":
    "Abra o {brand} nesse computador, com a VPN da empresa ligada, e tente de novo.",
  "executor.history.error.busy": "As conversas deste computador já estão a caminho.",
  "executor.history.error.unknown": "As conversas não chegaram. Tente de novo.",
};
