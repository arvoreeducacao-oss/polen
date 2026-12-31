export const designPrinciples = [
  "One focal point: every slide or screen has one thing to see first, made clear by size, weight and color, then a second level and a quiet third level. Never three things shouting at once.",
  "Grid and alignment: put every block on a grid and align edges to it; keep the same margins and the same headline position everywhere. Left-align text; center only a short cover line or a single number.",
  "Space: empty space is part of the design. Group related items tightly and separate groups widely, with spacing from one scale (8, 16, 24, 32, 48, 64, 96). If it feels full, remove something instead of shrinking it.",
  "Contrast: text against its background at least 4.5:1, or 3:1 for very large text. No light gray on white, no mid gray on dark, no text over a busy photo without a solid or gradient layer behind it.",
  "Color: a background, a text color, a muted text color and one accent for the key word, number or series; a second accent only when it carries meaning. Use the same palette everywhere.",
  "Type: at most two families, or one family in two weights. Tabular figures for numbers that line up (font-variant-numeric: tabular-nums). Line height about 1.05 for large headings and 1.4 to 1.5 for text. Give headings text-wrap: balance so no word is left alone on the last line.",
  "Charts: draw them as inline SVG, one message per chart stated in the title, data labeled directly instead of a legend, the series that matters in the accent and the rest muted, bars from zero, no 3D, no shadows, at most faint horizontal guide lines.",
  "Motion: animate only to direct attention, reveal a sequence or show a change; one easing (cubic-bezier(.2,.7,.2,1)) and short times (0.3 to 0.8 seconds); no bounces, spins or endless loops apart from a slow ambient background.",
  "Brand: when the company's instructions or skills describe its brand, follow them: its colors as the palette, its fonts where they are available (otherwise the closest available font), its tone in the words, and its logo, small, on the cover and on the closing slide or in the page header when the logo is an image in this conversation.",
];

export const slideDesignGuide = [
  "Canvas: 1920 x 1080. Margins: 120px left and right, 96px top and bottom; a 12-column grid with 32px gutters inside them. Headlines start at the same place on every slide.",
  "Sizes: display 120 to 180px for a cover or a big number, headline 64 to 96px, subhead 36 to 44px, body 28 to 36px, captions and sources 20 to 24px, never smaller.",
  'Words: one idea per slide and at most about 30 words on it. The headline states the point as a sentence ("Churn fell 18% after onboarding calls"), not a topic ("Churn"). Everything else you would say goes in the notes.',
  "Layouts: vary them from slide to slide: cover, section divider, one big statement, big number with context, two columns (text and image, before and after), three cards, a 3 to 5 step process or timeline, a chart with its takeaway, a quote, and a closing slide with the ask. Never a wall of bullets: three short bullets at most.",
  "Images fill their frame with object-fit: cover, never stretched; one image per slide, full bleed or in a clear frame.",
  "Before you finish, check every slide for text that could overflow its box at its size, pieces off the grid, slides that are crowded or empty, and weak contrast.",
];

export const pageDesignGuide = [
  "For web pages and apps (html and react artifacts) follow the same design principles: body text 16 to 18px with line height 1.5, a text column of 60 to 75 characters, headings on a 1.25 scale, an 8px spacing scale, 24 to 48px of padding around sections, system font stacks (fonts cannot load from the internet), layouts with CSS grid or flex that work from 360px wide to large screens, visible focus states, and real empty and error states.",
];

export const slideReferenceDeck = {
  css: ":root{--page:#fefefc;--card:#f4f4f2;--ink:#1f1d18;--muted:#66635b;--line:#e4e2db;--honey:#ffc21a;--honey-soft:#fff3cc;--honey-text:#805800} .polen-slide{background:var(--page);color:var(--ink);font-family:Figtree,sans-serif} .frame{position:absolute;inset:96px 120px} .eyebrow{display:inline-flex;align-items:center;gap:16px;font:700 26px/1 Figtree;color:var(--honey-text)} .eyebrow::before{content:'';width:14px;height:14px;border-radius:50%;background:var(--honey)} .headline{margin:32px 0 0;max-width:1480px;font:500 88px/1.04 Figtree;letter-spacing:-.025em;text-wrap:balance} .headline b{font-weight:800} .display{font:800 200px/1 Figtree;letter-spacing:-.04em;font-variant-numeric:tabular-nums} .body{margin:0;font:400 34px/1.45 Figtree;color:var(--muted)} .source{position:absolute;left:0;bottom:0;font:500 22px/1.3 Figtree;color:var(--muted)} .pollen{position:absolute;right:-24px;top:-40px;width:560px;height:560px;background:radial-gradient(circle,var(--honey) 4px,transparent 4.5px) 0 0/32px 32px;-webkit-mask-image:radial-gradient(circle,#000 18%,transparent 68%);mask-image:radial-gradient(circle,#000 18%,transparent 68%)} .enter{animation:enter .7s cubic-bezier(.2,.7,.2,1) both} @keyframes enter{from{opacity:0;transform:translateY(28px)}} .steps{position:absolute;left:0;right:0;bottom:0;display:grid;grid-template-columns:repeat(3,1fr);gap:32px;margin:0;padding:0;list-style:none} .steps li{min-height:380px;box-sizing:border-box;padding:48px;border-radius:40px;background:var(--card);transition:background-color .4s} .steps li[data-polen-step=current]{background:var(--honey-soft)} .steps b{display:inline-grid;place-items:center;width:64px;height:64px;border-radius:50%;background:var(--page);font:600 26px/1 'JetBrains Mono';color:var(--honey-text)} .steps li[data-polen-step=current] b{background:var(--honey);color:var(--ink)} .steps h3{margin:40px 0 12px;font:700 48px/1.1 Figtree} .steps p{margin:0;font:400 30px/1.45 Figtree;color:var(--muted)} .ask{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;gap:24px;padding:40px 48px;border-radius:40px;background:var(--card);font:600 34px/1.3 Figtree} .ask::before{content:'';flex:none;width:20px;height:20px;border-radius:50%;background:var(--honey)}",
  slides: [
    {
      label: "slide 1, cover",
      html: '<div class="frame"><div class="pollen enter"></div><div class="eyebrow enter">Q3 sales kickoff</div><h1 class="headline enter" style="margin-top:300px;font-size:128px;animation-delay:.12s">What we <b>close</b><br>by September 30</h1><p class="source">Northwind · July 8</p></div>',
      notes: "Welcome. Three plays, one number, one ask.",
    },
    {
      label: "slide 2, big number and chart",
      html: '<div class="frame"><div class="eyebrow">Pipeline</div><h2 class="headline">Win-back deals <b>doubled</b> in six weeks</h2><div class="display" style="position:absolute;left:0;top:380px">2.1×</div><p class="body" style="position:absolute;left:0;top:610px;width:600px">From 14 to 30 open deals since the annual plan launched.</p><svg style="position:absolute;right:0;bottom:56px" width="860" height="460" viewBox="0 0 860 460" font-family="Figtree" font-size="24" fill="#66635b"><line x1="0" y1="400" x2="860" y2="400" stroke="#e4e2db" stroke-width="2"/><g fill="#e4e2db"><rect x="20" y="232" width="100" height="168" rx="16"/><rect x="160" y="208" width="100" height="192" rx="16"/><rect x="300" y="172" width="100" height="228" rx="16"/><rect x="440" y="136" width="100" height="264" rx="16"/><rect x="580" y="100" width="100" height="300" rx="16"/></g><rect x="720" y="40" width="100" height="360" rx="16" fill="#ffc21a" data-step="1"/><text x="770" y="24" text-anchor="middle" fill="#1f1d18" font-weight="700">30</text><text x="70" y="440" text-anchor="middle">W1</text><text x="770" y="440" text-anchor="middle">W6</text></svg><p class="source">Source: Northwind CRM, open deals per week</p></div>',
      notes: "Stop on the last bar.",
    },
    {
      label: "slide 3, process with builds",
      html: '<div class="frame"><div class="eyebrow">How we run it</div><h2 class="headline">Three steps, <b>one owner</b> each</h2><ol class="steps"><li data-step="1"><b>01</b><h3>List</h3><p>Every account that renews before December</p></li><li data-step="2"><b>02</b><h3>Call</h3><p>A first meeting with each owner this week</p></li><li data-step="3"><b>03</b><h3>Offer</h3><p>The annual plan, priced before renewal</p></li></ol></div>',
      notes: "One click per step.",
    },
    {
      label: "slide 4, closing with the ask",
      html: '<div class="frame"><div class="eyebrow">The ask</div><h2 class="headline" style="margin-top:260px;font-size:112px">Book your first <b>five</b><br>renewal calls by Friday</h2><p class="ask">Send the five names to your manager before Friday noon</p></div>',
      notes: "Pause, then ask for the five names.",
    },
  ],
};

export const slideDefaultLook = [
  "Default look: unless the person asks for another look, or the company's instructions or skills describe its own brand, give every deck the look of the reference example, which is the app's own identity.",
  "Light, first: a warm white page (#fefefc), dark ink (#1f1d18), muted text (#66635b), soft gray cards (#f4f4f2) with large rounded corners (32 to 48px), hairlines in #e4e2db, flat with no shadows or gradients.",
  "Honey (#ffc21a) only fills the one thing to see first on a slide: a bar, a dot, the current step. Text never sits in honey on a light page; honey-colored text uses #805800, and text on a honey fill uses the dark ink.",
  "Type: Figtree for headlines and text, with emphasis carried by weight (headline in 500 with the key words in 800); JetBrains Mono only for step numbers, figures that line up or code. No italics.",
  "Dark deck, when asked: page #121210, cards #1c1b18, ink #f2f0e9, muted #a8a49a, hairlines #2a2823, the same honey fill, and #ffd15c for honey-colored text.",
  "When the person or the company asks for their own brand, theme, colors or fonts, those win over this default.",
].join("\n");

export const slideReferenceExample = [
  "Reference example: a theme and four slides that follow the guide, as create_deck input.",
  `css: ${JSON.stringify(slideReferenceDeck.css)}`,
  ...slideReferenceDeck.slides.map(
    (slide) => `${slide.label}: ${JSON.stringify(slide.html)}, notes ${JSON.stringify(slide.notes)}`,
  ),
].join("\n");

export const slideDesignInstructions = [
  "Design guide for slides. Follow it every time you write or change slides.",
  ...designPrinciples,
  ...slideDesignGuide,
  slideReferenceExample,
].join("\n");

export const screenDesignGuide = [
  "Screens are drawn at their real size. Phone, 375 wide: 16 to 24px side margins and a 4-column grid. Tablet, 834 wide: 32px margins and 8 columns. Desktop, 1440 wide: content 1200 to 1280 wide and centered, 12 columns with 24 to 32px gutters.",
  "Type on screens: body 15 to 17px on a phone and 16 to 18px on a desktop, line height 1.4 to 1.5, headings on a 1.25 scale, labels and captions 12 to 14px and never smaller. Touch targets at least 44 x 44 on phones and tablets.",
  "Real copy: real labels, believable names, numbers and dates, never lorem ipsum or 'Button'. A button says what it does ('Create account', not 'Submit').",
  "States: draw the screens asked for and, where it matters, the empty, loading, error and success states as their own frames, named like 'Inbox · empty'. Show focus, hover and selected states inside a frame where they help.",
  "One system across frames: shared tokens in the design css (colors as CSS variables, a spacing scale, radius, a type scale) and component classes every frame reuses, so the header, navigation, fields and buttons look the same everywhere.",
  "Before you finish, check every frame for text that overflows or is cut, pieces off the grid, crowded or empty areas, weak contrast and touch targets that are too small.",
];

export const screenDesignInstructions = [
  "Design guide for screens. Follow it every time you write or change frames.",
  ...designPrinciples,
  ...screenDesignGuide,
].join("\n");
