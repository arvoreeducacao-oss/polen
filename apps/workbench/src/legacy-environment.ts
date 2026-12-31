type Environment = Record<string, string | undefined>;

const legacyPrefix = "MOSS_";
const currentPrefix = "POLEN_";

export function adoptLegacyEnvironment(env: Environment): void {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(legacyPrefix) || value === undefined) continue;
    const current = `${currentPrefix}${name.slice(legacyPrefix.length)}`;
    if (env[current] === undefined) env[current] = value;
  }
}

const processEnvironment = (globalThis as { process?: { env?: Environment } }).process?.env;
if (processEnvironment) adoptLegacyEnvironment(processEnvironment);
