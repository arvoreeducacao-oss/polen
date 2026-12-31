import { rastroGrain, rastroTrail } from "@polen/shared/brand";

export const composeBox = "M12.2 4H9a5 5 0 0 0-5 5v6a5 5 0 0 0 5 5h6a5 5 0 0 0 5-5v-3.2";
export const composePen =
  "M18.4 3.2a1.7 1.7 0 0 1 2.4 2.4l-7.9 7.9a2 2 0 0 1-.9.5l-2.3.6a.25.25 0 0 1-.3-.3l.6-2.3a2 2 0 0 1 .5-.9z";

function solid(path: string): string {
  return `<svg viewBox="0 0 256 256" fill="currentColor"><path d="${path}"/></svg>`;
}

export const appIcons = {
  chats: solid(
    "M128,20A108,108,0,0,0,31.85,177.23L21,209.66A20,20,0,0,0,46.34,235l32.43-10.81A108,108,0,1,0,128,20Zm0,192a84,84,0,0,1-42.06-11.27,12,12,0,0,0-6-1.62,12.1,12.1,0,0,0-3.8.62l-29.79,9.93,9.93-29.79a12,12,0,0,0-1-9.81A84,84,0,1,1,128,212Z",
  ),
  chatsOn: solid(
    "M232,128A104,104,0,0,1,79.12,219.82L45.07,231.17a16,16,0,0,1-20.24-20.24l11.35-34.05A104,104,0,1,1,232,128Z",
  ),
  agent: `<svg viewBox="10 5 84 84" fill="none"><path d="${rastroTrail}" stroke="currentColor" stroke-width="8.6" stroke-linecap="round"/><circle cx="${rastroGrain.cx}" cy="${rastroGrain.cy}" r="9.5" fill="currentColor"/></svg>`,
  drive: solid(
    "M216,68H133.39l-26-29.29a20,20,0,0,0-15-6.71H40A20,20,0,0,0,20,52V200.62A19.41,19.41,0,0,0,39.38,220H216.89A19.13,19.13,0,0,0,236,200.89V88A20,20,0,0,0,216,68ZM44,56H90.61l10.67,12H44ZM212,196H44V92H212Z",
  ),
  driveOn: solid(
    "M216,72H131.31L104,44.69A15.88,15.88,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.41,15.41,0,0,0,39.39,216h177.5A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM40,56H92.69l16,16H40Z",
  ),
  compose: `<svg viewBox="0 0 24 24" fill="none"><path d="${composeBox}" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="${composePen}" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>`,
} as const;
