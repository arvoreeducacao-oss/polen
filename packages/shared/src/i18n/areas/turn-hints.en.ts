export const turnHintsEn = {
  "turnHints.label": "Tips for this chat",
  "turnHints.dismiss": "Dismiss tip",
  "turnHints.useConnector":
    "{brand} opened {site} in the browser {uses} times. {connector} is connected: next time, ask {brand} to use {connector}. It is faster and sends less to the AI.",
  "turnHints.approvalWait":
    "A request waited {minutes} min for your OK. Turn on notifications to see requests as soon as they come.",
  "turnHints.approvalWait.action": "Turn on notifications",
  "turnHints.toolFailing.user_browser":
    "Using your browser failed {failures} times. Check that it is open and the {brand} extension is on.",
  "turnHints.toolFailing.browser":
    "{brand}'s own browser failed {failures} times. Some sites block it; {brand} can use your browser instead.",
  "turnHints.toolFailing.connector": "{tool} failed {failures} times. The connector may need you to sign in again.",
  "turnHints.toolFailing.other": "{tool} failed {failures} times in this answer.",
  "turnHints.ask": "Ask {brand} how to fix it",
  "turnHints.ask.user_browser": "Using my browser failed several times in your last answer. How do I fix it?",
  "turnHints.ask.browser": "Your own browser failed several times in your last answer. How do I fix it?",
} as const;
