export const forcedGitSettings: readonly (readonly [string, string])[] = [
  ["safe.bareRepository", "explicit"],
  ["core.fsmonitor", "false"],
];

function configCount(value: string | undefined): number {
  if (value === undefined || !/^\d{1,4}$/.test(value)) return 0;
  return Number(value);
}

export function withSafeGitConfig(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  const kept = configCount(env.GIT_CONFIG_COUNT);
  for (const [name, value] of Object.entries(env)) {
    const index = /^GIT_CONFIG_(?:KEY|VALUE)_(\d+)$/.exec(name)?.[1];
    if (name === "GIT_CONFIG_COUNT" || (index !== undefined && Number(index) >= kept)) continue;
    next[name] = value;
  }
  forcedGitSettings.forEach(([key, value], offset) => {
    next[`GIT_CONFIG_KEY_${kept + offset}`] = key;
    next[`GIT_CONFIG_VALUE_${kept + offset}`] = value;
  });
  next.GIT_CONFIG_COUNT = String(kept + forcedGitSettings.length);
  return next;
}
