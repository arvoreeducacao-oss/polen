import type { deckEn } from "./deck.en.ts";

export const deckPtBR: Record<keyof typeof deckEn, string> = {
  "deck.slideOf": "Slide {index} de {total}",
  "deck.slides": "Slides",
  "deck.slideThumb": "Slide {index}",
  "deck.builds_one": "{count} passo",
  "deck.builds_other": "{count} passos",
  "deck.playBuilds": "Ver animação",
  "deck.playBuildsHelp": "Mostra as animações e os passos do slide, um clique de cada vez",
  "deck.undo": "Desfazer",
  "deck.askSlide": "Perguntar ao {brand} sobre o slide {index}",
  "deck.askElement": "Perguntar ao {brand} sobre isto",
  "deck.askNewSlide": "Pedir um slide",
  "deck.askLabel.slide": "Slide {index}",
  "deck.askLabel.element": "Slide {index}: {element}",
  "deck.askLabel.newSlide": "Um slide novo depois do slide {index}",
  "deck.editText": "Editar texto",
  "deck.editHint":
    "Clique numa parte do slide para perguntar ao {brand} sobre ela. Clique duas vezes num texto para editá-lo.",
  "deck.element.image": "Imagem",
  "deck.element.drawing": "Desenho",
  "deck.element.other": "Elemento",
  "deck.notes": "Notas de quem apresenta",
  "deck.notesPlaceholder": "O que dizer neste slide",
  "deck.present.build": "Passo {current} de {total}",
  "deck.present.nextBuild": "Próximo passo",
  "deck.present.upNextBuild": "A seguir · passo {current} de {total}",
  "deck.present.upNextSlide": "Próximo slide",
  "deck.export.pdf": "PDF",
  "deck.export.pdfHelp":
    "Um slide por página, com todos os passos à mostra. Abre a janela de imprimir: escolha Salvar como PDF.",
  "deck.export.pptx": "PowerPoint (.pptx), slides em imagem",
  "deck.export.pptxHelp":
    "Cada slide vira uma imagem em tela cheia, com as notas. Para editar os slides no PowerPoint, peça ao {brand} um PowerPoint editável.",
};
