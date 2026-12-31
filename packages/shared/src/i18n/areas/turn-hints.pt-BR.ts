import type { turnHintsEn } from "./turn-hints.en.ts";

export const turnHintsPtBR: Record<keyof typeof turnHintsEn, string> = {
  "turnHints.label": "Dicas para esta conversa",
  "turnHints.dismiss": "Dispensar dica",
  "turnHints.useConnector":
    "O {brand} abriu {site} no navegador {uses} vezes. {connector} está conectado: da próxima vez, peça ao {brand} para usar {connector}. É mais rápido e manda menos para a IA.",
  "turnHints.approvalWait":
    "Um pedido esperou {minutes} min pelo seu OK. Ligue as notificações para ver os pedidos assim que chegarem.",
  "turnHints.approvalWait.action": "Ligar notificações",
  "turnHints.toolFailing.user_browser":
    "Usar o seu navegador falhou {failures} vezes. Veja se ele está aberto e com a extensão do {brand} ligada.",
  "turnHints.toolFailing.browser":
    "O navegador do próprio {brand} falhou {failures} vezes. Alguns sites bloqueiam esse navegador; o {brand} pode usar o seu no lugar.",
  "turnHints.toolFailing.connector": "{tool} falhou {failures} vezes. Talvez o conector peça para você entrar de novo.",
  "turnHints.toolFailing.other": "{tool} falhou {failures} vezes nesta resposta.",
  "turnHints.ask": "Perguntar ao {brand} como resolver",
  "turnHints.ask.user_browser": "Usar o meu navegador falhou várias vezes na sua última resposta. Como resolvo?",
  "turnHints.ask.browser": "O seu próprio navegador falhou várias vezes na sua última resposta. Como resolvo?",
};
