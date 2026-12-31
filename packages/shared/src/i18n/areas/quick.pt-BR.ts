import type { quickEn } from "./quick.en.ts";

export const quickPtBR: Record<keyof typeof quickEn, string> = {
  "quick.placeholder": "Pergunte qualquer coisa ao {brand}",
  "quick.label": "Pergunta rápida",
  "quick.hint": "Enter envia · Esc fecha",
  "quick.sending": "Abrindo a conversa…",
  "quick.failed": "Não deu para enviar. Tente de novo.",
  "quick.noAi": "Conecte uma IA no {brand} primeiro.",
  "quick.loading": "Carregando…",
  "quick.settings.title": "Atalho de pergunta rápida",
  "quick.settings.help":
    "Abre uma janelinha para perguntar ao {brand} de qualquer lugar. Aperte as teclas novas para trocar.",
  "quick.settings.onThisComputer":
    "Abre uma janelinha para perguntar ao {brand} de qualquer lugar. Cada computador tem o seu atalho.",
  "quick.settings.record": "Aperte as teclas · Esc cancela",
  "quick.settings.change": "Trocar",
  "quick.settings.turnOff": "Desligar",
  "quick.settings.off": "Desligado",
  "quick.settings.saved": "Atalho salvo",
  "quick.settings.failed": "Não deu para salvar o atalho.",
  "quick.settings.taken": "Outro app já usa esse atalho. Escolha outro.",
  "quick.settings.needsModifierMac": "Segure ⌘, ⌃, ⌥ ou ⇧ e aperte uma tecla.",
  "quick.settings.needsModifierOther": "Segure Ctrl, Alt, Shift ou Win e aperte uma tecla.",
};
