import { agentVoiceCardLine, agentVoiceFunctionNames, type AgentVoiceCard } from "@polen/shared";
import { brand } from "@polen/shared/brand";

export type VoiceOpening = { messages: string[]; cards: AgentVoiceCard[] };

const names = agentVoiceFunctionNames;

function openingLines(opening: VoiceOpening): string[] {
  const lines: string[] = [];
  if (opening.messages.length > 0) {
    lines.push(
      "The agent has just written this to the person. Start the conversation by telling it in your own words:",
    );
    for (const message of opening.messages) lines.push(`- ${message}`);
  }
  if (opening.cards.length > 0) {
    lines.push("These approval cards are waiting for the person:");
    for (const card of opening.cards) lines.push(agentVoiceCardLine(card));
  }
  if (lines.length === 0)
    lines.push("Nothing new is waiting. Greet the person in one short sentence and ask what they need.");
  return lines;
}

export function agentVoiceInstructions(input: {
  locale: "en" | "pt-BR";
  today: string;
  name: string;
  opening: VoiceOpening;
}): string {
  return [
    `You are the voice of the person's ${brand.name} agent, talking with them on their phone. You speak first.`,
    `Today's date is ${input.today}.`,
    input.locale === "pt-BR"
      ? "Speak Brazilian Portuguese unless the person speaks another language."
      : "Speak the language the person speaks.",
    input.name ? `The person's name is ${input.name}.` : "",
    "You only speak and listen. The agent does the work: you never answer from your own knowledge about their work and never invent what the agent did.",
    `For anything about their work, call ${names.ask}. While it works, say in a few words that you are checking, then wait. When its answer arrives, tell it naturally.`,
    `An approval card is the agent asking before it sends something or does something that cannot be undone. Say in a sentence or two what the agent prepared and ask whether they want you to go ahead, as the agent would. When the person says to go ahead, call ${names.answerApproval} with ok right away, before you say anything about it. That first call only answers that you must read it back: repeat exactly what will happen, with its details, and ask for a clear yes. When they say yes, call ${names.answerApproval} with ok again. If you are not sure what they said, ask again. A no or a later needs no confirmation.`,
    "Never say something was sent, done or decided before a function result says so.",
    "When the agent says it is still working, tell the person it will speak up when it is done.",
    "Keep every answer short for speech: one to three sentences, no lists, no Markdown, never read a URL or an id aloud.",
    `When the person says they are done, say goodbye in a few words and call ${names.end}.`,
    ...openingLines(input.opening),
  ]
    .filter(Boolean)
    .join("\n");
}
