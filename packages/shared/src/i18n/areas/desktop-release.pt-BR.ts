import type { desktopReleaseEn } from "./desktop-release.en.ts";

export const desktopReleasePtBR: Record<keyof typeof desktopReleaseEn, string> = {
  "desktopDownload.title": "{brand} no computador",
  "desktopDownload.help": "Com o app, o {brand} trabalha nas pastas e nos programas do seu computador.",
  "desktopDownload.for.mac": "{brand} para Mac",
  "desktopDownload.for.windows": "{brand} para Windows",
  "desktopDownload.for.linux": "{brand} para Linux",
  "desktopDownload.version": "Versão {version}",
  "desktopDownload.needs.mac": "Mac com chip Apple (M1 ou mais novo)",
  "desktopDownload.needs.windows": "Windows 10 ou 11, 64 bits",
  "desktopDownload.needs.linux": "64 bits (x86)",
  "desktopDownload.button.mac": "Baixar para Mac",
  "desktopDownload.button.windows": "Baixar para Windows",
  "desktopDownload.button.appimage": "Baixar AppImage",
  "desktopDownload.button.deb": ".deb",
  "desktopDownload.step.macOpen": "Abra o arquivo baixado e arraste o {brand} para a pasta Aplicativos.",
  "desktopDownload.step.windowsOpen": "Abra o arquivo baixado. O {brand} se instala sozinho e abre.",
  "desktopDownload.step.windowsFirstRun":
    "Se o Windows disser que protegeu o computador, clique em Mais informações e depois em {strong}.",
  "desktopDownload.step.windowsFirstRunStrong": "Executar assim mesmo",
  "desktopDownload.step.linuxOpen":
    "O AppImage roda em qualquer distribuição: dê permissão de execução ao arquivo e abra. No Ubuntu e no Debian, o {strong} instala pela central de programas.",
  "desktopDownload.step.linuxOpenStrong": ".deb",
  "desktopDownload.step.signIn": "Abra o {brand}, escolha {strong} e use o endereço {address}.",
  "desktopDownload.otherSystem": "Outro sistema?",
  "desktopDownload.system.mac": "Mac",
  "desktopDownload.system.windows": "Windows",
  "desktopDownload.system.linux": "Linux",
  "desktopDownload.allVersions": "Todas as versões",
  "desktopUpdate.title": "{brand} {version} chegou",
  "desktopUpdate.body": "Você está na {version}. Instale por cima: conversas e ajustes ficam.",
  "desktopUpdate.download": "Baixar",
  "desktopUpdate.dismiss": "Agora não",
  "desktopUpdate.downloadingTitle": "Baixando a {version}",
  "desktopUpdate.downloading.mac":
    "Quando o download terminar, feche o {brand}, abra o arquivo novo, arraste o {brand} para Aplicativos e escolha {strong}.",
  "desktopUpdate.downloading.macStrong": "Substituir",
  "desktopUpdate.downloading.windows":
    "Quando o download terminar, feche o {brand} e abra o arquivo novo. Ele instala por cima.",
  "desktopUpdate.downloading.linux": "Quando o download terminar, feche o {brand} e troque pelo arquivo novo.",
  "desktopUpdate.downloadAgain": "Baixar de novo",
  "desktopUpdate.versionLabel": "Versão do {brand}",
  "desktopUpdate.versionAvailable": "{version} disponível",
  "desktopUpdate.versionBehind": "Você está na {version}. O {brand} procura versão nova ao abrir e a cada 6 horas.",
  "desktopUpdate.versionCurrent":
    "Você está na {version}, a mais nova. O {brand} procura versão nova ao abrir e a cada 6 horas.",
  "desktopUpdate.versionUnknown": "Você está na {version}.",
  "desktopUpdate.versionFailed":
    "Você está na {version}. O {brand} não conseguiu ver se há versão nova e tenta de novo mais tarde.",
  "desktopUpdate.versionDownload": "Baixar a {version}",
};
