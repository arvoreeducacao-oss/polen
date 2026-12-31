import type { slackEn } from "./slack.en.ts";

export const slackPtBR: Record<keyof typeof slackEn, string> = {
  "slack.outside": "Só respondo a quem é da {company} e usa o {brand}.",
  "slack.noAccount":
    "Para me chamar aqui, entre uma vez no {brand} com a sua conta da {company}: {link}. Depois me chame de novo.",
  "slack.noAccountNoLink":
    "Para me chamar aqui, entre uma vez no {brand} com a sua conta da {company}. Depois me chame de novo.",
  "slack.empty": "Oi! Diga o que você precisa na mesma mensagem em que me chamar.",
  "slack.approval": "Estou esperando a sua aprovação no {brand}: {link}",
  "slack.privateNotice":
    "Mandei a resposta para {person} por mensagem direta, porque ela usa dados que só essa pessoa pode ver.",
  "slack.privateHeader": "A sua resposta desta thread: {link}",
  "slack.privateHeaderNoLink": "A sua resposta de uma thread do Slack:",
  "slack.openConversation": "Abrir no {brand}",
  "slack.failed.limit": "O seu plano de IA chegou ao limite. Escolha outra conexão no {brand}: {link}",
  "slack.failed.spend": "Você chegou ao seu limite de gasto com IA deste mês.",
  "slack.failed.noConnection": "Conecte uma IA no {brand} primeiro: {link}",
  "slack.failed.unavailable": "O seu {brand} não ligou a tempo. Tente de novo em um minuto.",
  "slack.failed.timeout": "Está demorando mais que o normal. A resposta fica no {brand}: {link}",
  "slack.failed.stopped": "A resposta foi interrompida no {brand}: {link}",
  "slack.failed.generic": "Não consegui responder desta vez. Veja o que aconteceu no {brand}: {link}",
  "slack.direct.unavailable": "Não estou disponível agora. Tente de novo mais tarde.",
  "slack.direct.outside": "Só respondo a pessoas da empresa que têm conta completa neste workspace.",
  "slack.direct.failed": "Não consegui responder desta vez. Tente de novo daqui a pouco.",
  "slack.direct.private": "A resposta usa dados da empresa, então enviei para {person} por mensagem direta.",
  "slack.link.missing_one": "{names} ainda não consegue abrir *{title}*.",
  "slack.link.missing_other": "{count} pessoas deste canal ainda não conseguem abrir *{title}*: {names}.",
  "slack.link.andMore": "{names} e mais {count}",
  "slack.link.grant.viewer": "Liberar para ver",
  "slack.link.grant.commenter": "Liberar para comentar",
  "slack.link.grant.editor": "Liberar para editar",
  "slack.link.dismiss": "Agora não",
  "slack.link.cannotShare_one":
    "{names} não consegue abrir *{title}*, e só quem é dono pode compartilhar. Peça no {brand}: {link}",
  "slack.link.cannotShare_other":
    "{count} pessoas deste canal não conseguem abrir *{title}*: {names}. Só quem é dono pode compartilhar. Peça no {brand}: {link}",
  "slack.link.granted.viewer": "Pronto. Agora todo mundo do canal pode ver *{title}*.",
  "slack.link.granted.commenter": "Pronto. Quem não abria *{title}* agora pode comentar.",
  "slack.link.granted.editor": "Pronto. Quem não abria *{title}* agora pode editar.",
  "slack.link.nothingMissing": "Todo mundo do canal já consegue abrir *{title}*.",
  "slack.link.grantFailed": "Não consegui dar acesso. Compartilhe pelo {brand}: {link}",
  "slack.link.fromChannel": "Sobre o link que você colou em {channel}:",
  "slack.link.preview.status": "Status: {status}",
  "slack.link.chatOnlyYou":
    "Esse link abre um chat que só você vê no {brand}. Para mostrar a conversa, clique em Compartilhar no topo do chat e cole o link que ele gerar.",
};
