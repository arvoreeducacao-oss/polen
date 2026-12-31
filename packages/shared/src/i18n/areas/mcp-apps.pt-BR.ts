import type { mcpAppsEn } from "./mcp-apps.en.ts";

export const mcpAppsPtBR: Record<keyof typeof mcpAppsEn, string> = {
  "mcpApp.serverApp": "App do {server}",
  "mcpApp.opening": "Abrindo o app",
  "mcpApp.fullscreen": "Abrir em tela cheia",
  "mcpApp.exitFullscreen": "Sair da tela cheia",
  "mcpApp.missing": "Este app não está neste aparelho",
  "mcpApp.missingHelp": "Ele abre no aparelho onde esta conversa rodou.",
  "mcpApp.failed": "O app não abriu",
  "mcpApp.waitingApproval": "Esperando o seu ok logo abaixo",
  "mcpApp.messageTitle": "O {server} quer mandar isto no chat",
  "mcpApp.send": "Mandar",
  "mcpApp.notNow": "Agora não",
};
