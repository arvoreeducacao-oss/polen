import { htmlDeckFonts, videoDataLimits, videoLimits } from "@polen/shared";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";

export const videoGuideToolName = "video_guide";

export const videoGuide = `# How to make a good video

A video is a list of scenes, one after the other, up to ${videoLimits.totalSeconds} seconds in all. Each scene is a small page you draw in HTML and CSS, with its own time, and it can also paint on a canvas in code. It does not need a picture to start from: an idea, a text or a few numbers is enough.

## Before you draw

- Decide the story: the one thing the viewer should remember, who watches, and where (a talk, a phone, a chat). One idea per scene, in few words.
- Unless the person asked otherwise: 6 to 30 seconds. When they ask for a film, a retrospective, a launch or something well made, take 40 to 120 seconds and follow "A film" below. Landscape for a talk, a slide or a chat; portrait for a phone, a status or a story. Do not ask about style or length when you can choose: choose, and say what you chose.
- Look at every picture the person sent before you use it. If the company has a brand skill, read it and use its colors and fonts.

## The scene

- The scene is the .polen-slide element at the size of the canvas: 1920 x 1080 in landscape, 1080 x 1920 in portrait, 1080 x 1080 in square. The shared look, the classes and the keyframes go in the css; each scene's html keeps only its content.
- No script tags and no external addresses: they do not run and the network is closed. What needs code goes in the scene's draw, explained below. Draw icons, charts, maps and figures as inline SVG.
- Pictures: src="polen-image:art_…" with an image artifact of this conversation, or url(polen-image:art_…) in css; src="moss-file:file_…" with an image file id. A picture the person attached comes with its file id: use the original, never a drawing of it, unless they asked for another look.
- A clip from create_clip goes in as <video src="moss-file:file_…"></video>, muted, and plays from the start of its scene; data-delay="1" starts it a second later and data-from="2" skips its first two seconds. It holds its last image when the scene is longer. Fill the frame with it (object-fit: cover), put a darker area behind the words, and let it be the whole scene instead of one card among others.
- Fonts by name: ${htmlDeckFonts.join(", ")}.

## Time

- Every CSS animation and every SVG animation counts from the start of its own scene: animation-delay: .4s is 0.4 seconds into that scene. Use animation-fill-mode both.
- Things enter in 0.4 to 0.8 seconds with cubic-bezier(.16,1,.3,1), one after the other by 0.08 to 0.15 seconds. Leave faster than you enter.
- A viewer reads about three words a second: a line stays on screen at least one second plus its reading time, after it arrived.
- Something is always moving, even slowly, and only one thing asks for the eye at a time.
- Hold the last image for about 2 seconds.

A pattern that works:

\`\`\`css
.polen-slide { background: #0f1a14; color: #fff; font-family: Geist, sans-serif; padding: 96px }
.in { animation: rise .7s calc(var(--d, 0) * 1s) cubic-bezier(.16, 1, .3, 1) both }
@keyframes rise { from { opacity: 0; transform: translateY(48px) } }
\`\`\`

\`\`\`html
<h1 class="in" style="--d:.2; font-size:140px">Orders doubled</h1>
<p class="in" style="--d:.5; font-size:56px">in one year</p>
\`\`\`

- A number that counts up: write the final number as the text of an element with data-count, such as <b data-count data-count-delay="0.3" data-count-seconds="1.2">12,480</b>. It counts from 0, or from data-count-from, and keeps the format you wrote.
- A line that draws itself: pathLength="1" on the path, stroke-dasharray: 1, and a keyframe that takes stroke-dashoffset from 1 to 0. A bar that grows: transform-origin at its base and scaleY from 0.

## Scenes drawn in code

CSS is enough for words, cards, charts and pictures that move. When a scene needs thousands of points, data that takes shape, one form that turns into another, a map, a path or a camera, give it draw: JavaScript that paints a canvas behind the html, for every frame. What several scenes share (the data, the colors, the positions) goes in code, which runs once.

- draw is the body of (ctx, t, scene) => { … }. ctx is a 2D context as large as the video, t is the seconds since the scene started, and scene has seconds, part (0 to 1), time (seconds in the whole video), index, width and height.
- The data of a file never goes in code: list the file in data, by its name, with the columns the film uses, and code reads its rows. data: [{ name: "orders", file: "orders-2026.csv", columns: ["day", "city"] }] gives data.orders, a list such as [{ day: "2026-03-14", city: "Oslo" }, …], up to ${videoDataLimits.rows.toLocaleString("en-US")} rows. Numbers arrive as numbers, and dates as text. When the rows need grouping or a sample, do it in code, or write a small CSV to /output with your analysis and list that one. So the points are the real rows, and you write code instead of copying numbers.
- Everything painted comes from t. Nothing is kept from one frame to the next, because the person jumps to any moment. For chance use random(n), which always answers the same for the same n.
- Put the words in the html, where the person can select and change them. Paint in the canvas what is not a sentence.
- Leave the words their own room: points under a sentence make it hard to read. Compute the drawing's area without the area of the title.
- These are already there, in code and in draw:
  - clamp(v, min, max), lerp(a, b, part), remap(v, a, b, c, d), mix("#hex", "#hex", part), random(n), noise(x, y)
  - ease.linear, in, out, inOut, expo, back, spring; during(t, start, seconds, curve) goes from 0 to 1; keys(t, [[0, 1], [2, 1.4, ease.out]]) follows a value, or a list of values, from moment to moment
  - points.text("12,480", count, { x, y, width, height }, "800 400px Geist"), points.picture(picture("polen-image:art_…"), count, box) with .colors, points.grid(count, box), points.disc(count, { x, y, radius }), points.scatter(count, box), points.line(count, [[x, y], …]), points.shape(count, box, (ctx, width, height) => …) for any figure you can fill. Each gives count positions as x, y, x, y, …
  - fly(from, to, part, { spread, bend, curve }) moves every point from one set of positions to the next, each at its own moment; dots(ctx, positions, radius) paints them in the fillStyle; up to 25,000 points play well
  - camera(ctx, scene, { x, y, zoom, turn }) before painting, picture("moss-file:file_…") for ctx.drawImage, once("name", () => …) for a value that is slow to compute
- Compute every set of positions in code, with the same count, so a scene starts exactly where the one before ended.

A film of one idea, each order a point:

\`\`\`js
// code
const count = 12480, ink = "#0b2bd6";
const orders = Array.from({ length: count }, (_, n) => ({ month: Math.floor(random(n + 0.1) ** 0.8 * 12), hour: random(n + 0.2) }));
const made = (place) => { const at = new Float32Array(count * 2); orders.forEach((order, n) => at.set(place(order, n), n * 2)); return at; };
const year = made((order, n) => [160 + ((order.month + random(n + 0.3)) / 12) * 1600, 380 + order.hour * 560]);
const stacked = Array(12).fill(0);
const bars = made((order) => { const n = stacked[order.month]++; return [170 + order.month * 134 + (n % 24) * 4.4, 940 - Math.floor(n / 24) * 9]; });
const total = points.text("12,480", count, { x: 200, y: 320, width: 1520, height: 460 }, "800 400px Geist");
// draw of the scene that goes from the year to the months
ctx.fillStyle = ink;
dots(ctx, fly(year, bars, during(t, 0.2, 2.4, ease.linear), { spread: 0.5 }), 2);
\`\`\`

## A film

A film people remember is a story, not a list of effects.

- Write one sentence that must stay in the viewer's head. Every scene serves it, and the ones that do not come out.
- Choose one character and keep it from the first scene to the last: a point, a line, a page, a word. It opens alone, becomes many, takes the shape of each thing you tell, and the last scene answers the first.
- Shape: a hook in the first 3 seconds that raises a question, 4 to 8 moments, one surprise (a scale nobody expected, a reveal you made them wait for), and a quiet close.
- Say it with the real numbers, dates and names the person gave you or that you read in their files. A figure gets a comparison the viewer can picture.
- Every scene has its own composition: change the scale, the side, the background and the density. Two scenes in a row never share a layout.
- Never cut by habit. A change of scene is born from what is moving: the bar becomes the horizon, the point falls into the next page, the camera goes through the letter. Start each scene from the positions, the color and the background where the last one ended.
- Join the scenes frame by frame: at t = 0 the new scene paints exactly what the one before painted at its last moment, the same positions, colors, sizes and opacity, and only then starts to change. Keep that shared state in code, so both scenes read the same values. A highlight or a dimming fades back before the scene ends, or goes on into the next one.
- Words come and go too: a line that does not continue leaves in the last half second of its scene, with an animation, and one that continues sits at the same place with no entrance. Words that vanish in one frame look like a blink.
- Where two scenes cannot meet, give the second one a transition, such as fade.
- At least two visible changes every ten seconds of a scene, and nothing still for more than three. After a big move, let it rest for one second.
- One short line per scene, large (90 px or more), and silence around it. If the drawing already says it, take the line out.
- Work in steps, so the person sees it grow: create_video with the code and the first scenes, then edit_video with insert_scene for the others, a few at a time.
- Then look at it with look_at_video, when you have that tool, at four or more moments of every scene, moves included. Fix words over points, text cut by the edge, empty scenes and every join the note says that jumps, and look again before you say it is ready.

## Sound

A film that is heard holds the viewer more. When you have create_sound, give a film a voice and music without being asked; a short loop, a GIF or a figure for a slide stays silent unless they ask. Without that tool the video is silent: say so only if they expected sound.

- Start from the voice. Write the narration first, as someone would say it out loud to one person: short sentences, one idea each, no list of features. Two to three words a second, and silence between the ideas.
- Make every sentence with create_sound in one call. It gives the exact length of each one. Then set the time of the scenes from those lengths: a scene lasts its voice plus about one second, so nobody is cut or rushed.
- Put each voice in the sounds of its scene, with at around 0.3 to 0.6 seconds and its words in label. A scene can hold two or three, one after the other, never on top of each other.
- The screen does not repeat the voice. While it tells the idea, the screen shows the number, the name or the figure, and that arrives at the word that says it.
- Music goes in the sounds of the whole video: one piece as long as the video, instrumental, described by its instruments, tempo and mood, that grows with the story and ends with it. It lowers by itself under the voice.
- Two to five effects at most, where something lands, opens or passes, at the exact moment it is seen. Never one per text.
- When you change the time of a scene, read the video again: it tells you where a voice is cut or steps on another.

## What makes it good

- Tie the scenes together: draw the element that stays at the same place in the next scene, so a cut feels like it grew or moved. Use the transitions fade, push, wipe and zoom only where the story turns.
- Text at 48 px or more in landscape and 64 px or more in portrait, at least 5% away from the edges.
- Move things the way they mean: a rise grows up, a path is drawn along, parts come together into the whole. Motion explains; it is not decoration.
- One typeface or two, one accent color, large differences in size. No default look: no purple gradients, no floating blobs, no emoji as icons, no card grid that fades in, no cream paper with a serif and one orange accent. Pick a look that belongs to the subject.
- When create_image is there, it makes a picture for a scene that needs a photo or an illustration nobody sent. The person approves its price. Describe one look for all of them, so they belong to the same film.
- A photo fills the frame and moves slowly (a scale from 1 to 1.08, or a slow pan), with a darker area behind the words. Crop to what matters, and never stretch it.
- To animate a figure, a chart or a diagram the person sent, do not slide the flat picture around. Rebuild its parts in SVG or HTML so each one can move, keep its words, colors and proportions, and end on something that matches the original.
- Only facts the person gave or you checked. Never invent a number, a quote or a logo to fill a scene.

- The same video in another shape is a new video: read the first one, create_video with the other format, and lay each scene out again for it. Leave the first one as it is.

## After

Tell the person in one or two sentences what the video shows and how long it is. They can play it, change any part, and download it as an MP4 or a GIF with the yellow button above the video. Do not record the file yourself for that.`;

export const videoGuideTool: ToolHandler = {
  definition: {
    name: videoGuideToolName,
    description:
      "How to make a good video or animation here, from an idea, a text, numbers, a photo or a figure. Read it before create_video.",
    inputSchema: { properties: {} },
  },
  run: async () => ({ output: videoGuide, isError: false }),
};
