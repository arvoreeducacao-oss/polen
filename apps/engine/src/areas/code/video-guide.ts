export const videoGuide = `# How to make a video here

A video is one HTML page you write. It is drawn frame by frame and saved as an MP4, so everything a page can draw can be in it: words, numbers, charts, shapes, SVG, canvas, photos. It does not need a picture to start from. An idea, a text or a few numbers is enough.

## Order of work

1. Decide the story before any code: the one thing the viewer should remember, who watches, and where (a talk, a phone, a chat). Write the scenes with their start and length. Unless the person asked otherwise: 6 to 30 seconds, 1920x1080, or 1080x1920 for a phone. Do not ask about style or length when you can choose; choose, and say what you chose.
2. Look at every picture in input/ with read_file before you use it. If the company has a brand skill, read it and use its colors and fonts.
3. Write the page in work/video/index.html.
4. Call preview_video with the start, the middle and the end of every scene (up to 9 moments a call; call it again for the rest). Look at the picture as someone who paid for this video: text cut or on top of something else, text too small, weak contrast over a photo, a moment with nothing on it, an element that never arrived. Fix and look again until nothing is wrong.
5. Call make_video once. It saves the file in output/, and the person sees it playing in the chat.
6. Tell the person in one or two sentences what the video shows and how long it is. Never describe something you did not see in a preview.

## The page

- \`<html data-seconds="12" data-width="1920" data-height="1080">\`. Up to 180 seconds and 1920 pixels a side. The body has exactly that size, no margin and overflow hidden.
- Time starts when the page opens and nothing else starts it. CSS animations and transitions, element.animate, SVG animation, requestAnimationFrame and timers all follow the clock of the video. No click, scroll or hover.
- No network. Use files in this folder by relative path, such as ../../input/photo.jpg. No library from a CDN, and none is needed.
- Fonts already here: Inter, Lato, League Spartan (posters), EB Garamond (editorial), JetBrains Mono, Liberation Sans and Serif, Noto Color Emoji. A font file in the folder also works with @font-face.
- A clip inside the video: \`<video src="..." muted data-start="3" data-from="10">\` starts at 3 s of the video, from second 10 of the clip.
- Sound: \`<audio src="..." data-start="0" data-from="0" data-volume="0.6" data-fade-out="2">\`. Only a sound file that is in the folder. The chat takes audio and clips only inside a .zip; unzip it in work/. There is no voice generator and no music library here: if the person asks for narration or music, say so and offer to use a file they send. Without sound, say the video is silent only if they expected sound.

## A pattern that works

\`\`\`html
<!doctype html>
<html lang="en" data-seconds="12" data-width="1920" data-height="1080">
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1920px; height: 1080px; overflow: hidden; position: relative; background: #0f1a14; color: #fff; font-family: Inter, sans-serif; }
  .scene { position: absolute; inset: 0; padding: 96px; visibility: hidden; animation: scene calc(var(--len) * 1s) calc(var(--at) * 1s); }
  @keyframes scene { from, to { visibility: visible } }
  .in { animation: rise .7s calc((var(--at) + var(--d, 0)) * 1s) cubic-bezier(.16, 1, .3, 1) both; }
  @keyframes rise { from { opacity: 0; transform: translateY(48px) } }
</style></head>
<body>
  <section class="scene" style="--at:0; --len:4"><h1 class="in" style="--d:.2; font-size:140px">...</h1></section>
  <section class="scene" style="--at:4; --len:8">...</section>
</body></html>
\`\`\`

--at and --len are inherited, so everything inside a scene is timed from its start with --d. Let a scene start a little before the previous one ends when one should cover the other. A number that counts, a chart that grows or a path that draws itself is easier in requestAnimationFrame, with the time it receives in milliseconds.

## What makes it good

- One idea per scene, in few words. A viewer reads about three words a second: a line stays on screen at least one second plus its reading time.
- Text at 48 px or more on a 1080p video, 64 px or more on a phone video. Keep everything 5% away from the edges.
- Something is always moving, and only one thing asks for the eye at a time. Things enter in 0.4 to 0.8 seconds with an ease that slows down at the end, one after the other by 0.08 to 0.15 seconds. Leave faster than you enter.
- Tie scenes together: let one element stay, grow or become the next one, instead of fading everything out and in again.
- Move things the way they mean: a rise grows up, a path is drawn along, parts come together into the whole. Motion explains; it is not decoration.
- Hold the last image for about 2 seconds.
- One typeface or two, one accent color, large differences in size. No default look: no purple gradients, no floating blobs, no emoji as icons, no card grid that fades in. Pick a look that belongs to the subject.
- A photo fills the frame and moves slowly (a scale from 1 to 1.08, or a slow pan) with a darker area behind the words. Crop to what matters, and never stretch it.
- To animate a figure, a chart or a diagram the person sent, do not slide the flat picture around. Rebuild its parts in SVG or HTML so each one can move, keep its words, colors and proportions, and end on something that matches the original. Compare your last frame with it.
- Only facts the person gave or you checked. Never invent a number, a quote or a logo to fill a scene.
- A GIF is for a chat, an email or a slide that cannot play a video: keep it under 8 seconds and simple, because it gets heavy.`;
