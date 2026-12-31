import { deckFromModelInput, type Deck } from "@polen/shared";

export function northwindDeck(): Deck {
  let next = 0;
  return deckFromModelInput(
    {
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
            { value: "$300K", body: "booked through the two partners in Spain" },
          ],
        },
        {
          layout: "three_columns",
          kicker: "Q3 sales kickoff",
          title: "Three plays for Q3",
          items: [
            { heading: "Expand in accounts", body: "The 40 accounts that renew before December." },
            { heading: "Win back on price", body: "Teams we lost to price in Q1." },
            { heading: "Partner channels", body: "Two partners in Spain, **$300K** by September." },
          ],
          notes: "Open with the renewal list: 40 accounts.\nAsk each owner for one first meeting.",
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
          layout: "bullets",
          title: "Next steps",
          body: "- Book the first meetings\n- Read the [renewal list](https://northwind.example/renewals)\n- Unsafe [link](javascript:alert(1))",
        },
        { layout: "closing", title: "Thank you", subtitle: "Questions in the channel" },
      ],
    },
    {
      newSlideId: () => {
        next += 1;
        return `s_web${String(next).padStart(4, "0")}`;
      },
    },
  );
}
