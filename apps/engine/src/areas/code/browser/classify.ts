import type { ElementInfo } from "./page-script.ts";

export type ActionWeight = "plain" | "submit" | "commit";

const word = (alternatives: string[]) => new RegExp(`(^|[^\\p{L}])(${alternatives.join("|")})([^\\p{L}]|$)`, "iu");

const commitWords = word([
  "buy",
  "buy now",
  "purchase",
  "pay",
  "pay now",
  "checkout",
  "check out",
  "place order",
  "order now",
  "complete order",
  "subscribe",
  "donate",
  "delete",
  "remove account",
  "close account",
  "cancel subscription",
  "transfer",
  "comprar",
  "compre",
  "pagar",
  "pague",
  "finalizar compra",
  "finalizar pedido",
  "fechar pedido",
  "concluir compra",
  "assinar",
  "contratar",
  "doar",
  "excluir",
  "apagar",
  "deletar",
  "transferir",
  "cancelar assinatura",
  "pagar ahora",
  "eliminar",
]);

const submitWords = word([
  "send",
  "submit",
  "post",
  "publish",
  "confirm",
  "save",
  "sign up",
  "register",
  "apply",
  "request",
  "reply",
  "comment",
  "share",
  "invite",
  "book",
  "reserve",
  "accept",
  "approve",
  "upload",
  "enviar",
  "envie",
  "publicar",
  "postar",
  "confirmar",
  "salvar",
  "cadastrar",
  "inscrever",
  "solicitar",
  "responder",
  "comentar",
  "compartilhar",
  "convidar",
  "agendar",
  "reservar",
  "aceitar",
  "aprovar",
  "candidatar",
  "guardar",
]);

function looksLikeButton(info: ElementInfo): boolean {
  if (info.tag === "button") return true;
  if (info.tag === "input" && ["submit", "button", "image", "reset"].includes(info.type)) return true;
  return info.role === "button" || info.role === "menuitem";
}

function submitsForm(info: ElementInfo): boolean {
  if (info.tag === "input" && (info.type === "submit" || info.type === "image")) return true;
  return info.tag === "button" && info.inForm && (info.type === "" || info.type === "submit");
}

export function weighClick(info: ElementInfo): ActionWeight {
  if (commitWords.test(info.name)) return "commit";
  if (submitsForm(info)) {
    return info.formButtons.some((name) => commitWords.test(name)) ? "commit" : "submit";
  }
  if (looksLikeButton(info) && submitWords.test(info.name)) return "submit";
  return "plain";
}

export function weighEnter(info: ElementInfo | null): ActionWeight {
  if (!info?.found || !info.inForm) return "plain";
  if (info.tag === "textarea") return "plain";
  return info.formButtons.some((name) => commitWords.test(name)) ? "commit" : "submit";
}
