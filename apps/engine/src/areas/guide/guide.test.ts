import { describe, expect, it } from "vitest";
import type { Connection } from "@polen/shared";
import { locales } from "@polen/shared/i18n";
import type { AreaContext } from "../context.ts";
import { guideInstructions, guideTool, guideToolName, openSettingsTool, registerGuide } from "./index.ts";
import { guideIndex, guideTopic, guideTopicIds } from "./topics.ts";
import { brand } from "@polen/shared/brand";

const northwindPlan: Connection = {
  id: "con_northwind",
  provider: "claude_code",
  kind: "plan",
  label: "Claude plan",
  baseUrl: null,
  account: "maria@northwind.example.com",
  status: "ready",
  errorCode: null,
  limitResetsAt: null,
  usageWindow: null,
  position: 0,
  hasKey: false,
  createdAt: "2026-11-01T00:00:00.000Z",
};

const signal = new AbortController().signal;

function fakeContext(kind: "chat" | "code"): AreaContext {
  return {
    repository: { getConversation: async (id: string) => ({ id, kind }) },
    connections: { list: async () => [northwindPlan] },
  } as unknown as AreaContext;
}

describe("Pólen guide", () => {
  it("names every screen and button with the label the person sees, in their language", () => {
    expect(guideTopic("automatic", "pt-BR")).toContain('"Automático: Sonnet 5.5" · "slides e design"');
    expect(guideTopic("automatic", "en")).toContain('"Redo only this answer with"');
    expect(guideTopic("search", "en")).toContain('"See all" beside a group');
    expect(guideTopic("search", "pt-BR")).toContain('"Ver tudo"');
    expect(guideTopic("web_search", "en")).toContain('"Tools" (the sliders icon');
    expect(guideTopic("web_search", "en")).toContain('"Web search"');
    expect(guideTopic("web_search", "pt-BR")).toContain('"Ferramentas"');
    expect(guideTopic("web_search", "pt-BR")).toContain('"Busca na web"');
    expect(guideTopic("thinking", "en")).toContain('"Deep"');
    expect(guideTopic("thinking", "pt-BR")).toContain('"Profundo"');
    expect(guideTopic("files", "en")).toContain('"Publish to a link" saves it to the company Drive');
    expect(guideTopic("company_models", "en")).toContain('"Refresh the model list"');
    expect(guideTopic("company_models", "pt-BR")).toContain('"Qual IA faz o quê"');
    expect(guideTopic("company_models", "pt-BR")).toContain('"Atualizar a lista de modelos"');
    expect(guideTopic("company_models", "en")).toContain('"Change the price…"');
    expect(guideTopic("company_models", "pt-BR")).toContain('"Mudar o preço…"');
    expect(guideTopic("files", "pt-BR")).toContain('"Publicar num link"');
    expect(guideTopic("code", "en")).toContain('"This chat\'s folder"');
    expect(guideTopic("code", "en")).toContain(
      'The card waits for the answer with no time limit; "Stop" ends the reply',
    );
    expect(guideTopic("allow_everything", "en")).toContain('"Allow everything"');
    expect(guideTopic("allow_everything", "en")).toContain('"Act without asking"');
    expect(guideTopic("allow_everything", "pt-BR")).toContain('"Permitir tudo"');
    expect(guideTopic("allow_everything", "pt-BR")).toContain('"Continuar pedindo"');
    expect(guideTopic("code", "pt-BR")).toContain('"Pasta da conversa"');
    expect(guideTopic("code", "pt-BR")).toContain('"Levar para um projeto"');
    expect(guideTopic("browser", "en")).toContain('"Opened"');
    expect(guideTopic("browser", "pt-BR")).toContain('"Leu a página"');
    expect(guideTopic("browser", "pt-BR")).toContain('"Navegador para a IA"');
    expect(guideTopic("files", "en")).toContain('"About this file" and a ⋯ menu ("More actions")');
    expect(guideTopic("files", "en")).toContain('"Show what changed" marks what that version changed');
    expect(guideTopic("files", "pt-BR")).toContain('"Mostrar o que mudou"');
    expect(guideTopic("files", "en")).toContain(
      "open beside a chat, takes the Drive's newer version within a few seconds",
    );
    expect(guideTopic("files", "en")).toContain('"Comments" holds the comments.');
    expect(guideTopic("files", "en")).toContain("each row under the header of a table can hold its own comments");
    expect(guideTopic("files", "pt-BR")).toContain('"Nesta linha · N"');
    expect(guideTopic("files", "pt-BR")).toContain('"Esta linha foi apagada"');
    expect(guideTopic("files", "en")).toContain(
      'On a saved chat, a "Page" or an HTML or React app, selecting text shows "Comment" under it',
    );
    expect(guideTopic("files", "pt-BR")).toContain(
      'On a saved chat, a "Página" or an HTML or React app, selecting text shows "Comentar" under it',
    );
    expect(guideTopic("files", "en")).toContain("Typing @ in the comment box");
    expect(guideTopic("files", "en")).toContain('the "Status" filter shows only the pages with one status');
    expect(guideTopic("files", "pt-BR")).toContain('"Rascunho", "Em revisão", "Decidido", "Entregue", "Encerrado"');
    expect(guideTopic("files", "en")).toContain('goes into the Drive under "My files" on its own');
    expect(guideTopic("files", "pt-BR")).toContain('"Meus arquivos" on its own');
    expect(guideTopic("files", "en")).toContain(
      'They show after the person\'s own folders under "Folders" in "My files"',
    );
    expect(guideTopic("files", "pt-BR")).toContain(
      '"Ver quem tem acesso" in the top bar lists everyone who can open it',
    );
    expect(guideTopic("files", "pt-BR")).toContain('pick "Mover para…"');
    expect(guideTopic("files", "en")).toContain('then "Your folders" with "Not in a folder"');
    expect(guideTopic("files", "en")).toContain(
      "Everyone who can open the artifact sees and changes that data, and the last change wins",
    );
    expect(guideTopic("files", "en")).toContain('on its page in "Files" and when it is opened from the company Drive');
    expect(guideTopic("apps", "en")).toContain("the app also reads and changes the data the team shares in it");
    expect(guideTopic("apps", "en")).toContain("Closing the app's window cancels a request it is still waiting on");
    expect(guideTopic("connectors", "en")).toContain(
      "Leaving the chat or closing the page cancels a request the app is still waiting on.",
    );
    expect(guideTopic("company_connectors", "pt-BR")).toContain('"Cliente OAuth da empresa (opcional)"');
    expect(guideTopic("connectors", "en")).toContain('linked with "Connect GitHub"');
    expect(guideTopic("connectors", "pt-BR")).toContain('"Detalhes"');
    expect(guideTopic("connectors", "pt-BR")).toContain('"Sempre permitir esta ferramenta"');
    expect(guideTopic("skills", "en")).toContain("Typing / in the message box");
    expect(guideTopic("vault", "en")).toContain('"Passwords and keys"');
    expect(guideTopic("vault", "pt-BR")).toContain('"Guardar no cofre"');
    expect(guideTopic("vault", "pt-BR")).toContain('"Você guardou a chave no cofre"');
    expect(guideTopic("vault", "pt-BR")).toContain('"chave escondida"');
    expect(guideTopic("vault", "pt-BR")).toContain('"Escondi a chave antes de mandar ao modelo"');
    expect(guideTopic("agents", "en")).toContain('"Agents"');
    expect(guideTopic("agents", "pt-BR")).toContain('"Pessoas"');
    expect(guideTopic("agents", "pt-BR")).toContain('"Onde ele responde"');
    expect(guideTopic("agents", "pt-BR")).toContain('"Conectar uma API de fora"');
    expect(guideTopic("agents", "en")).toContain('"Where it answers"');
    expect(guideTopic("agents", "pt-BR")).toContain('"Agentes da empresa"');
    expect(guideTopic("agents", "pt-BR")).toContain('"Edita"');
    expect(guideTopic("agents", "en")).toContain(
      "You change the prompt, skills, Drive folder, where it answers and the model",
    );
    expect(guideTopic("agents", "pt-BR")).toContain('"Pasta do Drive"');
    expect(guideTopic("agents", "pt-BR")).toContain('"Parar de ler esta pasta"');
    expect(guideTopic("your_agent", "en")).toContain('"Turn on your agent"');
    expect(guideTopic("your_agent", "pt-BR")).toContain('"Da próxima vez, enviar sozinho"');
    expect(guideTopic("your_agent", "pt-BR")).toContain('"Devolver"');
    expect(guideTopic("your_agent", "en")).toContain('"Can call you"');
    expect(guideTopic("your_agent", "pt-BR")).toContain('"Pode ligar para você"');
    expect(guideTopic("skills", "en")).toContain('"Always on"');
    expect(guideTopic("skills", "pt-BR")).toContain('"Sempre ligada"');
    expect(guideTopic("skills", "en")).toContain('"Used: skill-name"');
    expect(guideTopic("skills", "pt-BR")).toContain('"Usou: skill-name"');
  });

  it("walks through installing an artifact as an app and where its permissions live", () => {
    expect(guideTopic("apps", "en")).toContain('"Install as app"');
    expect(guideTopic("apps", "en")).toContain('"Installed apps"');
    expect(guideTopic("apps", "pt-BR")).toContain('"Instalar como app"');
    expect(guideTopic("apps", "pt-BR")).toContain('"Apps instalados"');
    expect(guideTopic("apps", "pt-BR")).toContain('"Sempre neste app"');
  });

  it("explains pins, the apps page and recent files with their labels", () => {
    expect(guideTopic("pins_and_recent", "en")).toContain('"Pin to sidebar"');
    expect(guideTopic("pins_and_recent", "pt-BR")).toContain('"Fixar no menu"');
    expect(guideTopic("pins_and_recent", "pt-BR")).toContain('"Os que você mais abre"');
    expect(guideTopic("pins_and_recent", "pt-BR")).toContain('"Você abriu"');
    expect(guideTopic("pins_and_recent", "en")).toContain("kept in the company Drive");
    expect(guideTopic("pins_and_recent", "en")).not.toContain("stay on this computer");
  });

  it("explains phone widgets with the names of their sizes", () => {
    expect(guideTopic("phone_widgets", "en")).toContain('"Small", "Medium" and "Large"');
    expect(guideTopic("phone_widgets", "pt-BR")).toContain('"Montando"');
    expect(guideTopic("phone_widgets", "pt-BR")).toContain('"Pequeno"');
    expect(guideTopic("phone_widgets", "en")).toContain('"Put on the phone"');
    expect(guideTopic("phone_widgets", "pt-BR")).toContain('"Tirar do celular"');
  });

  it("explains live views with the labels of their buttons and the approval that still applies", () => {
    expect(guideTopic("live_views", "en")).toContain('"Open as spreadsheet"');
    expect(guideTopic("live_views", "en")).toContain("Anything that leaves the computer still asks first");
    expect(guideTopic("live_views", "pt-BR")).toContain('"Montando"');
    expect(guideTopic("live_views", "pt-BR")).toContain('"Salvar no Drive"');
    expect(guideTopic("live_views", "pt-BR")).toContain('"Na tela: ..."');
  });

  it("walks through editing a document with the labels of its buttons", () => {
    expect(guideTopic("documents", "en")).toContain(`"Ask ${brand.name}"`);
    expect(guideTopic("documents", "en")).toContain('"Word (.docx)"');
    expect(guideTopic("documents", "en")).toContain('"Find in document"');
    expect(guideTopic("documents", "pt-BR")).toContain('"Sumário"');
    expect(guideTopic("documents", "pt-BR")).toContain('"Arquivos e pastas"');
    expect(guideTopic("documents", "pt-BR")).toContain('"Substituir tudo"');
    expect(guideTopic("documents", "pt-BR")).toContain("the number of a deleted row is not given again");
    expect(guideTopic("documents", "pt-BR")).toContain(`"Perguntar ao ${brand.name}"`);
    expect(guideTopic("documents", "pt-BR")).toContain('"Editar como documento"');
    expect(guideTopic("documents", "pt-BR")).toContain('"De Arquivos"');
    expect(guideTopic("documents", "en")).toContain('"Replace image"');
    expect(guideTopic("documents", "pt-BR")).toContain("Sem acesso a este documento.");
    expect(guideTopic("documents", "pt-BR")).toContain('"Editar opções"');
    expect(guideTopic("documents", "en")).toContain('"Person"');
    expect(guideTopic("documents", "pt-BR")).toContain('"Caixa de seleção"');
    expect(guideTopic("documents", "en")).toContain("A table is as wide as the text and starts at its left edge");
    expect(guideTopic("documents", "pt-BR")).toContain('"Só os meus"');
    expect(guideTopic("documents", "en")).toContain('"Add condition"');
    expect(guideTopic("documents", "pt-BR")).toContain('"Desagrupar"');
    expect(guideTopic("documents", "pt-BR")).toContain('"Tirar da linha"');
    expect(guideTopic("documents", "en")).toContain('"Choose from my files"');
  });

  it("walks through a board with the labels of its buttons", () => {
    expect(guideTopic("boards", "en")).toContain(`"Ask ${brand.name} about the selection"`);
    expect(guideTopic("boards", "en")).toContain('"Excalidraw file"');
    expect(guideTopic("boards", "pt-BR")).toContain(`"Perguntar ao ${brand.name} sobre a seleção"`);
    expect(guideTopic("boards", "pt-BR")).toContain('"Arquivo do Excalidraw"');
    expect(guideTopic("boards", "en")).toContain('"Open on a board"');
    expect(guideTopic("boards", "pt-BR")).toContain('"Abrir no quadro"');
    expect(guideTopic("boards", "pt-BR")).toContain('"Tela cheia"');
  });

  it("says a new chat opens with the last model and where it goes when that one is out", () => {
    expect(guideTopic("models", "en")).toContain("the last model you used");
    expect(guideTopic("models", "pt-BR")).toContain('"Ordem de reserva"');
  });

  it("says Pólen reads Excel workbooks people attach and opens them as spreadsheets", () => {
    expect(guideTopic("attachments", "en")).toContain("Excel (.xlsx, .xls, .ods)");
    expect(guideTopic("attachments", "en")).toContain("coding sessions included");
    expect(guideTopic("attachments", "en")).toContain("a PNG, JPEG, GIF or WebP file it reads in the company Drive");
    expect(guideTopic("attachments", "en")).toContain(`ask ${brand.name} to open it as a spreadsheet`);
  });

  it("says a file a connector brings becomes an attachment of the chat", () => {
    expect(guideTopic("connectors", "en")).toContain("downloaded from Google Drive, the file becomes an attachment");
    expect(guideTopic("connectors", "pt-BR")).toContain("A file over 30 MB is not brought in");
  });

  it("tells an admin how to publish a company skill with its files", () => {
    expect(guideTopic("company_skills", "en")).toContain('"Choose a folder"');
    expect(guideTopic("company_skills", "pt-BR")).toContain('"Escolher .skill ou .zip"');
    expect(guideTopic("company_skills", "pt-BR")).toContain('"Arquivos"');
  });

  it("tells an admin how to turn a connector on for the company, with the identity and the tool rules", () => {
    expect(guideTopic("company_connectors", "en")).toContain('"Company connectors"');
    expect(guideTopic("company_connectors", "en")).toContain('"MCP server by address"');
    expect(guideTopic("company_connectors", "pt-BR")).toContain('"Identidade do Pólen"');
    expect(guideTopic("company_connectors", "pt-BR")).toContain('"Credencial da empresa"');
    expect(guideTopic("company_connectors", "en")).toContain('"Reads only" or "Writes"');
    expect(guideTopic("company_connectors", "pt-BR")).toContain('"Só lê" or "Escreve"');
  });

  it("tells an admin where to paste the company's Slack app tokens", () => {
    expect(guideTopic("company_slack", "en")).toContain('"Connect Slack"');
    expect(guideTopic("company_slack", "pt-BR")).toContain('"Token do app"');
    expect(guideTopic("company_slack", "pt-BR")).toContain('"Desligar"');
  });

  it("tells people how to call the assistant from Slack and who reads the answer", () => {
    const topic = guideTopic("slack", "en");
    expect(topic).toContain("mention @");
    expect(topic).toContain("by direct message");
    expect(topic).toContain("waits in");
  });

  it("tells an admin how to let an address in from the connector dialog", () => {
    expect(guideTopic("connectors", "en")).toContain('"Allow for Company and connect"');
    expect(guideTopic("connectors", "pt-BR")).toContain('"Tirar da lista"');
    expect(guideTopic("connectors", "pt-BR")).toContain('"Pedir liberação"');
    expect(guideTopic("connectors", "en")).toContain('"Allow for everyone"');
  });

  it("walks through videos with the labels of their buttons", () => {
    expect(guideTopic("videos", "en")).toContain('"Video (MP4)"');
    expect(guideTopic("videos", "en")).toContain('"Make a vertical version"');
    expect(guideTopic("videos", "pt-BR")).toContain('"Baixar"');
    expect(guideTopic("videos", "pt-BR")).toContain('"Pedir uma mudança aqui"');
  });

  it("walks through HTML presentations with the labels of their buttons", () => {
    expect(guideTopic("html_presentations", "en")).toContain(`"Ask ${brand.name} about this"`);
    expect(guideTopic("html_presentations", "en")).toContain('"Play builds"');
    expect(guideTopic("html_presentations", "pt-BR")).toContain('"Editar texto"');
    expect(guideTopic("html_presentations", "pt-BR")).toContain(`"Perguntar ao ${brand.name} sobre o slide N"`);
    expect(guideTopic("html_presentations", "pt-BR")).toContain('"Visão de quem apresenta"');
    expect(guideTopic("html_presentations", "pt-BR")).toContain('"PowerPoint (.pptx), slides em imagem"');
  });

  it("walks through presentations with the labels of their buttons", () => {
    expect(guideTopic("presentations", "en")).toContain(`"Ask ${brand.name} about slide N"`);
    expect(guideTopic("presentations", "en")).toContain('"PowerPoint (.pptx)"');
    expect(guideTopic("presentations", "pt-BR")).toContain(`"Perguntar ao ${brand.name} sobre o slide N"`);
    expect(guideTopic("presentations", "pt-BR")).toContain('"Apresentar"');
    expect(guideTopic("presentations", "en")).toContain('"Apply to all slides"');
    expect(guideTopic("presentations", "pt-BR")).toContain('"Esmaecer"');
    expect(guideTopic("presentations", "pt-BR")).toContain('"PDF com as notas"');
  });

  it("walks through the spreadsheet with the toolbar and export labels", () => {
    expect(guideTopic("spreadsheets", "en")).toContain('"Fill color"');
    expect(guideTopic("spreadsheets", "en")).toContain('"Excel workbook (.xlsx)"');
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Cor de fundo"');
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Exportar"');
    expect(guideTopic("spreadsheets", "en")).toContain("Shift+V pastes only the values");
    expect(guideTopic("spreadsheets", "en")).toContain("double-click a column border");
    expect(guideTopic("spreadsheets", "en")).toContain("A long press followed by a drag chooses several cells");
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Linhas e colunas"');
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Bordas"');
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Congelar"');
    expect(guideTopic("spreadsheets", "en")).toContain(`The cells ${brand.name} changed light up`);
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Colar só os valores"');
    expect(guideTopic("spreadsheets", "pt-BR")).toContain('"Duplicar"');
    expect(guideTopic("spreadsheets", "en")).toContain(`a box with "${brand.name}" marks the cell it is writing`);
    expect(guideTopic("spreadsheets", "en")).toContain(`attach it and ask ${brand.name} to open it as a spreadsheet`);
  });

  it("says how to open a Drive item to the whole company and that it is never a public link", () => {
    expect(guideTopic("files", "en")).toContain(
      '"General access" switches between "Restricted" and "Everyone at the company"',
    );
    expect(guideTopic("files", "en")).toContain("It is never a public link");
    expect(guideTopic("files", "pt-BR")).toContain('"Toda a empresa"');
  });

  it("says where each e-mail is turned off", () => {
    expect(guideTopic("notifications", "en")).toContain('"Mentions and replies"');
    expect(guideTopic("notifications", "pt-BR")).toContain('"Aparelho novo"');
  });

  it("says where a waiting request shows on every screen and how to get a system notification for it", () => {
    expect(guideTopic("notifications", "en")).toContain('"Open request"');
    expect(guideTopic("notifications", "en")).toContain('at the top of the menu, under "Needs you"');
    expect(guideTopic("phone_screens", "en")).toContain('A bar at the bottom has "Chat", "Agent" and "Drive"');
    expect(guideTopic("phone_screens", "en")).toContain("Pulling a list down from its top reads it again.");
    expect(guideTopic("phone_screens", "en")).toContain('The button with two lines at the top left ("Open the menu")');
    expect(guideTopic("phone_screens", "pt-BR")).toContain('"Fixados"');
    expect(guideTopic("phone_screens", "pt-BR")).toContain('"Precisa de você"');
    expect(guideTopic("phone_screens", "en")).toContain('"Sign out of this device", at the end');
    expect(guideTopic("agents", "en")).toContain('On a phone, "Company agents" is in the menu');
    expect(guideTopic("updates", "en")).toContain('the same line shows at the top of "Chat"');
    expect(guideTopic("notifications", "pt-BR")).toContain('"Ativar avisos"');
    expect(guideTopic("notifications", "en")).toContain("incognito");
  });

  it("says when a design fits better than a document or a presentation, and where it is listed", () => {
    expect(guideTopic("designs", "en")).toContain('"Designs"');
    expect(guideTopic("designs", "en")).toContain("For writing, ask for a document; for slides, a presentation");
    expect(guideTopic("designs", "pt-BR")).toContain('"Arquivos"');
    expect(guideIndex()).toContain("- designs: Screens");
    expect(guideTopic("designs", "en")).toContain('"Move the canvas (H, or hold Space)"');
    expect(guideTopic("designs", "pt-BR")).toContain('"Começar o protótipo aqui"');
    expect(guideTopic("designs", "pt-BR")).toContain(`"Pedir ao ${brand.name} para desenhar"`);
    expect(guideTopic("designs", "en")).toContain('"Link to a frame"');
    expect(guideTopic("designs", "pt-BR")).toContain('"Imagens PNG (.zip)"');
    expect(guideTopic("designs", "pt-BR")).toContain('"Testar" at the top right');
  });

  it("explains the tips under a long answer and where each one leads", () => {
    expect(guideTopic("chat_tips", "en")).toContain('"Turn on notifications"');
    expect(guideTopic("chat_tips", "en")).toContain('"Dismiss tip"');
    expect(guideTopic("chat_tips", "pt-BR")).toContain('"Ligar notificações"');
    expect(guideTopic("chat_tips", "pt-BR")).toContain(`"Perguntar ao ${brand.name} como resolver"`);
    expect(guideIndex()).toContain("- chat_tips: The tips under a long answer");
  });

  it("explains the question card, skipping, writing instead and changing the answers", () => {
    expect(guideTopic("questions", "en")).toContain('"Other answer"');
    expect(guideTopic("questions", "pt-BR")).toContain('"Pular"');
    expect(guideTopic("questions", "pt-BR")).toContain('"Suas respostas"');
    expect(guideTopic("questions", "pt-BR")).toContain('"Ou responda escrevendo"');
    expect(guideIndex()).toContain("- questions: When");
  });

  it("says where to download the desktop app and where its version and updates live", () => {
    expect(guideTopic("desktop_app", "en")).toContain('"Computers and phone"');
    expect(guideTopic("desktop_app", "en")).toContain('"Pólen version"');
    expect(guideTopic("desktop_app", "pt-BR")).toContain('"Pólen no computador"');
    expect(guideTopic("desktop_app", "pt-BR")).toContain('"Executar assim mesmo"');
  });

  it("tells a desktop linked to a company where this Mac's settings are and what to do out of reach", () => {
    expect(guideTopic("desktop_company", "en")).toContain('"Settings on this computer…"');
    expect(guideTopic("desktop_company", "pt-BR")).toContain('"Configurações deste computador…"');
    expect(guideTopic("desktop_company", "pt-BR")).toContain('"Deixar a nuvem usar este computador?"');
    expect(guideTopic("desktop_company", "pt-BR")).toContain('"Tentar de novo"');
    expect(guideTopic("desktop_company", "pt-BR")).toContain('"Trocar o endereço da empresa"');
    expect(guideTopic("desktop_company", "en")).toContain('"Disconnect from the company"');
  });

  it("tells where the switch for the person's own browser lives, on the desktop and on the company's Pólen", () => {
    const topic = guideTopic("user_browser", "pt-BR");
    expect(topic).toContain('"Este computador"');
    expect(topic).toContain('"Deixar o Pólen da sua empresa trabalhar neste computador"');
    expect(topic).toContain("Mac, Windows or Linux");
  });

  it("tells how to call Pólen into a Google Meet call and who sees the button", () => {
    const topic = guideTopic("meeting_button", "en");
    expect(topic).toContain('"Chamar o Pólen"');
    expect(topic).toContain("bottom left");
    expect(topic).toContain("company_connectors");
    expect(topic).toContain("never what is said");
    expect(guideTopic("user_browser", "en")).toContain("runs its own Pólen");
  });

  it("tells where a Mac shares its folders and how its earlier chats come over", () => {
    expect(guideTopic("this_mac", "en")).toContain('"Shared folders"');
    expect(guideTopic("this_mac", "en")).toContain('"Bring earlier chats"');
    expect(guideTopic("this_mac", "pt-BR")).toContain('"Trazer conversas antigas"');
    expect(guideTopic("this_mac", "en")).toContain("Claude Code and Codex signed in on it");
    expect(guideTopic("this_mac", "en")).toContain("Ollama or LM Studio running on the computer");
    expect(guideTopic("this_mac", "en")).toContain("can also use the computer's browser");
  });

  it("tells that a right click on a recent chat renames, pins, archives or deletes it", () => {
    expect(guideTopic("privacy", "pt-BR")).toContain(
      '"Recentes" list opens "Renomear", "Fixar", "Arquivar" and "Apagar"',
    );
    expect(guideTopic("privacy", "en")).toContain('"Recent" list opens "Rename", "Pin", "Archive" and "Delete"');
    expect(guideTopic("privacy", "pt-BR")).toContain('"Compartilhar"');
    expect(guideTopic("privacy", "pt-BR")).toContain('"Exportar em Markdown"');
    expect(guideTopic("privacy", "en")).toContain('"Share"');
    expect(guideTopic("privacy", "en")).toContain('"Export as Markdown"');
    expect(guideTopic("files", "pt-BR")).toContain('"Compartilhar" in the top bar saves the chat');
    expect(guideTopic("files", "en")).toContain('"Share" in the top bar saves the chat');
    expect(guideTopic("privacy", "pt-BR")).toContain('"Fixar" (or "Desafixar")');
    expect(guideTopic("privacy", "en")).toContain('"Pin" (or "Unpin")');
  });

  it("tells that the assistant moves many chats into a project at once", () => {
    expect(guideTopic("projects", "en")).toContain("To move many chats at once");
    expect(guideTopic("memory", "en")).toContain("move them into the projects by their titles");
  });

  it("tells how to rename a project and where its menu is", () => {
    expect(guideTopic("projects", "en")).toContain('double-click its name under "Pinned" in the sidebar');
    expect(guideTopic("projects", "en")).toContain(
      'has "Rename", "Pin project" or "Unpin project", and "Delete project"',
    );
    expect(guideTopic("projects", "pt-BR")).toContain('"Renomear"');
    expect(guideTopic("projects", "pt-BR")).toContain('"Apagar projeto"');
  });

  it("tells how to pin projects and project chats", () => {
    expect(guideTopic("projects", "en")).toContain('"Pin project"');
    expect(guideTopic("projects", "en")).toContain('"Unpin project"');
    expect(guideTopic("projects", "pt-BR")).toContain('"Fixar projeto"');
    expect(guideTopic("projects", "pt-BR")).toContain('"Desafixar projeto"');
    expect(guideTopic("projects", "en")).toContain('under "Pinned" in the sidebar');
    expect(guideTopic("pins_and_recent", "pt-BR")).toContain('"Fixar projeto" shows under "Fixados" too');
  });

  it("tells how live editing works on a company Drive document", () => {
    expect(guideTopic("live_documents", "en")).toContain(`"${brand.name} is filling Owner, 2 of 4"`);
    expect(guideTopic("live_documents", "pt-BR")).toContain(`"O ${brand.name} está preenchendo Owner, 2 de 4"`);
    expect(guideTopic("live_documents", "en")).toContain('can press "Stop"');
    expect(guideTopic("live_documents", "pt-BR")).toContain('"Parar"');
    expect(guideTopic("live_documents", "en")).toContain("After 30 seconds without it the document turns read-only");
    expect(guideTopic("live_documents", "en")).toContain("the copy's value wins");
    expect(guideTopic("live_documents", "pt-BR")).toContain('"Guardado nesta cópia"');
    expect(guideTopic("live_documents", "en")).toContain('"Open in the Drive"');
    expect(guideTopic("live_documents", "pt-BR")).toContain(`"Editar no ${brand.name}" moves to "Mais ações"`);
    expect(guideTopic("live_documents", "en")).toContain('"Back to the current version"');
    expect(guideTopic("live_documents", "en")).toContain(
      "While a document, a spreadsheet, a board, a presentation or a design is open for live editing, the panel beside a chat that has a copy of it joins it",
    );
    expect(guideTopic("live_documents", "pt-BR")).toContain("A sua cópia nesta conversa tem mudanças");
    expect(guideIndex()).toContain("- live_documents: ");
  });

  it("tells how new versions arrive on the web and what the sidebar line means", () => {
    const english = guideTopic("updates", "en");
    expect(english).toContain('"Updating Pólen"');
    expect(english).toContain('"Update now"');
    expect(english).toContain('The company Drive in "Files" does not wait');
    const portuguese = guideTopic("updates", "pt-BR");
    expect(portuguese).toContain('"Atualizando o Pólen"');
    expect(portuguese).toContain('"Sai em instantes"');
  });

  it("tells what the call buttons open in an app that cannot call the agent yet", () => {
    expect(guideTopic("your_agent", "en")).toContain(
      'In an older version of the app, those buttons open "Talk with your agent"',
    );
    expect(guideTopic("your_agent", "pt-BR")).toContain('"Falar com seu agente" instead, where "Falar agora" starts');
  });

  it("has a summary and a body for every topic in every language", () => {
    for (const id of guideTopicIds) {
      expect(guideIndex()).toContain(`- ${id}: `);
      for (const locale of locales) expect(guideTopic(id, locale).length).toBeGreaterThan(40);
    }
  });

  it("tells the model to point at the web search switch only when it is off", () => {
    const off = guideInstructions({ locale: "pt-BR", webSearch: false }).join("\n");
    expect(off).toContain(guideToolName);
    expect(off).toContain('"Ferramentas" → "Busca na web"');
    expect(off).toContain("Do not schedule a task");
    const on = guideInstructions({ locale: "pt-BR", webSearch: true }).join("\n");
    expect(on).not.toContain("Web search is off");
  });

  it("shows a button to a settings page instead of the way there, and only to pages it knows", async () => {
    expect(guideInstructions({ locale: "en", webSearch: true }).join("\n")).toContain("call open_settings");
    const tool = openSettingsTool();
    expect(tool.definition.name).toBe("open_settings");
    const connectors = await tool.run({ page: "connectors" }, { conversationId: "chat_1", signal });
    expect(connectors.isError).toBe(false);
    expect(connectors.output).toContain("button");
    expect(connectors.output).not.toContain("desktop app");
    const computer = await tool.run({ page: "this_computer" }, { conversationId: "chat_1", signal });
    expect(computer.output).toContain("only in the desktop app");
    const invented = await tool.run({ page: "billing" }, { conversationId: "chat_1", signal });
    expect(invented.isError).toBe(true);
  });

  it("answers with the topic and what is connected right now, without the account", async () => {
    const tool = guideTool(async () => ({ locale: "en", webSearch: false, connections: [northwindPlan] }));
    const topic = await tool.run({ topic: "connect_ai" }, { conversationId: "chat_1", signal });
    expect(topic.isError).toBe(false);
    expect(topic.output).toContain('"AI and usage"');
    expect(topic.output).toContain("Connected AIs: Claude plan (ready).");
    expect(topic.output).toContain("Web search for this message: off.");
    expect(topic.output).not.toContain("northwind.example.com");

    const index = await tool.run({}, { conversationId: "chat_1", signal });
    expect(index.output).toContain("- web_search: ");

    const unknown = await tool.run({ topic: "billing" }, { conversationId: "chat_1", signal });
    expect(unknown.isError).toBe(true);
  });

  it("joins chats but not coding sessions, and follows the message's web search switch", async () => {
    const [chat] = registerGuide(fakeContext("chat"), { locale: async () => "en" }).contributors;
    const withoutSearch = await chat?.("chat_1", { webSearch: false, research: false });
    expect(withoutSearch?.tools.map((tool) => tool.definition.name)).toEqual([guideToolName, "open_settings"]);
    expect(withoutSearch?.instructions.join("\n")).toContain('"Tools" → "Web search"');
    const withResearch = await chat?.("chat_1", { webSearch: false, research: true });
    expect(withResearch?.instructions.join("\n")).not.toContain("Web search is off");

    const [code] = registerGuide(fakeContext("code"), { locale: async () => "en" }).contributors;
    const session = await code?.("chat_2", { webSearch: false, research: false });
    expect(session).toEqual({ instructions: [], tools: [] });
  });
});
