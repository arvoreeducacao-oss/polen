import { z } from "zod";
import { companyFeatures, type CompanyFeature } from "@polen/shared";
import { brand } from "@polen/shared/brand";

export type FeatureFlags = {
  enabledFor(person: { email: string }): Promise<CompanyFeature[]>;
};

export type PostHogFlagsConfig = { url: string; projectKey: string };

export const noFeatureFlags: FeatureFlags = { enabledFor: async () => [] };

export function withoutFeatures(flags: FeatureFlags, removed: readonly CompanyFeature[]): FeatureFlags {
  return {
    enabledFor: async (person) => (await flags.enabledFor(person)).filter((feature) => !removed.includes(feature)),
  };
}

export const featureFlagCacheMs = 60_000;
export const featureFlagTimeoutMs = 2_000;

export function featureFlagKey(feature: CompanyFeature): string {
  return `${brand.slug}-${feature}`;
}

const FlagsAnswer = z.object({
  flags: z.record(z.string(), z.object({ enabled: z.boolean() })),
});

type CachedAnswer = { at: number; features: CompanyFeature[] };

export class PostHogFeatureFlags implements FeatureFlags {
  private readonly config: PostHogFlagsConfig;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly cache = new Map<string, CachedAnswer>();
  private readonly pending = new Map<string, Promise<CompanyFeature[]>>();

  constructor(config: PostHogFlagsConfig, options: { fetch?: typeof fetch; now?: () => number } = {}) {
    this.config = config;
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  async enabledFor(person: { email: string }): Promise<CompanyFeature[]> {
    const email = person.email.trim().toLowerCase();
    const cached = this.cache.get(email);
    if (cached && this.now() - cached.at < featureFlagCacheMs) return cached.features;
    const running = this.pending.get(email);
    if (running) return running;
    const asking = this.ask(email, cached?.features ?? []).finally(() => this.pending.delete(email));
    this.pending.set(email, asking);
    return asking;
  }

  private async ask(email: string, fallback: CompanyFeature[]): Promise<CompanyFeature[]> {
    const features = await this.evaluate(email).catch(() => fallback);
    this.cache.set(email, { at: this.now(), features });
    return features;
  }

  private async evaluate(email: string): Promise<CompanyFeature[]> {
    const response = await this.fetchFn(new URL("/flags/?v=2", this.config.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: this.config.projectKey,
        distinct_id: email,
        person_properties: { email },
        flag_keys_to_evaluate: companyFeatures.map(featureFlagKey),
      }),
      signal: AbortSignal.timeout(featureFlagTimeoutMs),
    });
    if (!response.ok) throw new Error(`feature flags answered ${response.status}`);
    const answer = FlagsAnswer.parse(await response.json());
    return companyFeatures.filter((feature) => answer.flags[featureFlagKey(feature)]?.enabled === true);
  }
}
