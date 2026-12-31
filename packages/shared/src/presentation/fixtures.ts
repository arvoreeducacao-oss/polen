import type { DeckInput } from "./deck.ts";

export function sequentialSlideIds(): { newSlideId: () => string; newElementId: () => string } {
  let next = 0;
  let nextElement = 0;
  return {
    newSlideId: () => {
      next += 1;
      return `s_test${String(next).padStart(4, "0")}`;
    },
    newElementId: () => {
      nextElement += 1;
      return `e_test${String(nextElement).padStart(4, "0")}`;
    },
  };
}

export const kickoffDeckInput: DeckInput = {
  theme: "moss",
  footer: "Northwind · July 8",
  slides: [
    { layout: "title", kicker: "Q3 sales kickoff", title: "What we close by September 30", subtitle: "Sales team" },
    {
      layout: "big_numbers",
      kicker: "Q3 sales kickoff",
      title: "The goals",
      items: [
        { value: "$2.4M", body: "in new annual contracts" },
        { value: "45 days", body: "average sales cycle, down from 58" },
      ],
    },
    {
      layout: "three_columns",
      title: "Three plays for Q3",
      items: [
        { heading: "Expand in accounts", body: "The 40 accounts that renew before December." },
        { heading: "Win back on price", body: "Teams we lost to price in Q1." },
        { heading: "Partner channels", body: "Two partners in Spain." },
      ],
      notes: "Open with the renewal list.",
    },
    {
      layout: "chart",
      title: "Pipeline by stage",
      chart: {
        type: "column",
        categories: ["Qualified", "Demo done", "Proposal", "Negotiation"],
        series: [{ name: "Pipeline", values: [4.8, 3.1, 1.9, 0.9] }],
        prefix: "$",
        suffix: "M",
      },
    },
    {
      layout: "table",
      title: "Owners",
      table: {
        header: ["Play", "Owner", "Due"],
        rows: [
          ["Expand", "Marta Silva", "Sep 30"],
          ["Win back", "Diego Rocha"],
        ],
      },
    },
    { layout: "closing", title: "Thank you", subtitle: "Questions in the channel" },
  ],
};
