---
name: polen-guide
description: Keep Pólen's own guide (the polen_guide tool the assistant reads to explain Pólen to the person) in step with the interface. Use whenever a change adds, moves, renames, hides or removes a feature, setting, screen, button or menu the person can use, changes an i18n label that names one, or adds a company policy that hides one. Also use when the assistant explains Pólen wrong or invents a menu.
---

# Pólen's own guide

Pólen explains itself through the `polen_guide` tool. When the person asks how to do something in Pólen, the model calls it and gives the steps with the exact labels it returns. If the guide is stale, the model sends the person to a menu that no longer exists.

## Where it lives

| File                                        | What it holds                                                                                        |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `apps/engine/src/areas/guide/topics.ts`     | The content: `guideTopicIds` and one topic per feature, each with a one-line `summary` and a `body`. |
| `apps/engine/src/areas/guide/index.ts`      | The tool, the lines added to the system prompt of every chat, and the live state the tool reports.   |
| `apps/engine/src/areas/guide/guide.test.ts` | The tests.                                                                                           |

## When a change touches something the person uses

1. Find the topic that covers it in `topics.ts`. If none fits, add an id to `guideTopicIds` and an entry to `topics`. The types make you do both.
2. Write or fix the path the person follows, from where they start, in short sentences:
   - Name every button, menu, tab and screen with `l("<i18n key>")`, never with literal text. `l` renders the label in quotes, in the person's language, and the typecheck fails when a key is removed or renamed.
   - Start settings paths from `settingsButton`, the button with the person's name at the bottom of the sidebar.
   - Say where an unlabeled control sits, for example "the sliders icon next to the + button in the message box".
   - Say when the feature is hidden: a company policy, an attached folder, incognito, the desktop app only, a phone screen.
3. Keep `summary` to one line. The model reads the list of summaries to choose a topic.
4. If the model needs per-message state to answer well, the way it needs to know that web search is off, add it to `liveState` or `guideInstructions` in `index.ts`. Never put an account, email, key or token there.
5. Run `vitest run src/areas/guide/guide.test.ts` in `apps/engine`. When the topic is new or its wording matters, add an expectation for one of its labels in both locales.

## Rules

- English only, like the rest of the code. The person's language comes from the labels.
- Describe what the interface does today, not plans.
- No file paths or internals, except where the person's data lives.
- One topic per feature the person would ask about. Split a topic that grows past a handful of sentences.
