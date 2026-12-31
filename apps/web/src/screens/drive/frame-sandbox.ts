const driveFrameBase = "allow-scripts allow-forms allow-modals allow-downloads";

export function driveFrameSandbox(links: boolean): string {
  return links ? `${driveFrameBase} allow-popups allow-popups-to-escape-sandbox` : driveFrameBase;
}
