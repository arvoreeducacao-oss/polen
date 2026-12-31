import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";

const folder = "/work/probe";
mkdirSync(`${folder}/input`, { recursive: true });
process.chdir(folder);

const run = (file, args) => execFileSync(file, args, { maxBuffer: 20_000_000, stdio: ["ignore", "pipe", "inherit"] });
const fail = (reason) => {
  process.stderr.write(`${reason}\n`);
  process.exit(1);
};

const fonts = run("fc-list", [":", "family"]).toString();
for (const family of ["Inter", "Lato", "League Spartan", "EB Garamond", "JetBrains Mono", "Noto Color Emoji"]) {
  if (!fonts.includes(family)) fail(`the font ${family} is missing`);
}

run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "input/tone.mp3"]);
run("ffmpeg", ["-v", "error", "-i", "input/tone.mp3", "-af", "volume=0.4", "input/quiet.mp3"]);
run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=0x0000ff:s=320x180", "-frames:v", "1", "input/photo.png"]);
writeFileSync(
  "page.html",
  `<!doctype html><html data-seconds="2" data-width="640" data-height="360"><head><style>
body{margin:0;background:#fff;width:640px;height:360px;overflow:hidden}
#box{position:absolute;left:0;top:0;width:320px;height:180px;background:#f00;animation:move .4s .2s both linear}
@keyframes move{from{transform:none}to{transform:translate(320px,180px)}}
img{position:absolute;left:0;top:180px}
</style></head><body><img src="input/photo.png"><div id="box"></div>
<audio src="input/tone.mp3" data-fade-out="0.5"></audio></body></html>`,
);

const answer = (args) => JSON.parse(run("polen-video", args).toString().trim().split("\n").at(-1));
const preview = answer(["preview", "page.html", "--at", "0,1", "--out", "preview.jpg"]);
if (!preview.ok || preview.problems.length > 0) fail(`the preview failed: ${JSON.stringify(preview)}`);
const made = answer(["make", "page.html", "--out", "output/video.mp4", "--out", "output/video.gif"]);
if (!made.ok || !made.sound || made.problems.length > 0) fail(`the video failed: ${JSON.stringify(made)}`);
for (const file of made.files) if (statSync(file.path).size < 1000) fail(`${file.path} is empty`);

const colorAt = (seconds, x, y) => [
  ...run("ffmpeg", [
    ...["-v", "error", "-ss", String(seconds), "-i", "output/video.mp4", "-frames:v", "1"],
    ...["-vf", `crop=8:8:${x}:${y},scale=1:1`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]),
];
const isRed = ([red, green, blue]) => red > 200 && green < 60 && blue < 60;
const isBlue = ([red, green, blue]) => blue > 200 && red < 60 && green < 60;
if (!isRed(colorAt(0, 100, 80))) fail("the first frame is not the start of the animation");
for (const moment of [0.8, 1.2, 1.9]) {
  if (!isRed(colorAt(moment, 500, 280))) fail(`the animation did not stay at its end at ${moment} s`);
  if (!isBlue(colorAt(moment, 100, 280))) fail(`the picture is missing at ${moment} s`);
}
const streams = run("ffprobe", [
  "-v",
  "error",
  "-show_entries",
  "stream=codec_name",
  "-of",
  "csv=p=0",
  "output/video.mp4",
]).toString();
if (!streams.includes("h264") || !streams.includes("aac")) fail(`unexpected streams: ${streams}`);
const loudness = (name) => {
  writeFileSync(
    `${name}.html`,
    `<!doctype html><html data-seconds="2" data-width="640" data-height="360"><body><audio src="input/${name}.mp3" data-level="-20"></audio></body></html>`,
  );
  const evened = answer(["make", `${name}.html`, "--out", `output/${name}.mp4`]);
  if (!evened.ok || evened.problems.length > 0) fail(`the ${name} sound failed: ${JSON.stringify(evened)}`);
  const samples = run("ffmpeg", ["-v", "error", "-i", `output/${name}.mp4`, "-f", "f32le", "-ac", "1", "-"]);
  let sum = 0;
  for (let at = 0; at + 4 <= samples.length; at += 4) sum += samples.readFloatLE(at) ** 2;
  return 10 * Math.log10(sum / (samples.length / 4));
};
const [tone, quiet] = [loudness("tone"), loudness("quiet")];
if (!(Math.abs(tone - quiet) < 1)) fail(`two files at one level came out at ${tone} and ${quiet} dB`);
process.stdout.write("a video with a picture, motion and even sound came out right\n");
