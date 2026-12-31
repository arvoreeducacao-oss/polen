import type { boardEn } from "./board.en.ts";

export const boardPtBR: Record<keyof typeof boardEn, string> = {
  "board.loading": "Abrindo o quadro…",
  "board.loadFailed": "O quadro não abriu.",
  "board.retry": "Tentar de novo",
  "board.empty.title": "Um quadro em branco",
  "board.empty.help":
    "Desenhe com as ferramentas acima ou peça ao {brand} um fluxo, um diagrama ou um mural de post-its.",
  "board.export.png": "Imagem PNG",
  "board.export.pngHelp": "Uma foto do quadro inteiro, para slides e conversas.",
  "board.export.svg": "Imagem SVG",
  "board.export.svgHelp": "Fica nítida em qualquer tamanho, para ferramentas de design e a web.",
  "board.export.pdf": "PDF",
  "board.export.pdfHelp": "Uma página com o quadro inteiro, para imprimir ou enviar.",
  "board.export.excalidraw": "Arquivo do Excalidraw",
  "board.export.excalidrawHelp": "Abre no Excalidraw com todas as formas ainda editáveis.",
  "board.askAboutSelection": "Perguntar ao {brand} sobre a seleção",
  "board.selection_one": "1 elemento do quadro",
  "board.selection_other": "{count} elementos do quadro",
  "board.saveFailed": "Não deu para salvar esta mudança. Desfaça ou tente de outro jeito.",
  "board.comment": "Abrir comentário",
  "board.commentBy": "Abrir comentário de {initials}",
};
