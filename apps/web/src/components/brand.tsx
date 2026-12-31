import { modelOwner, type ProviderId } from "@polen/shared";
import { providerIcons, type ProviderIcon } from "./provider-icons.ts";

const providerIconFor: Partial<Record<ProviderId, ProviderIcon>> = {
  anthropic: providerIcons.anthropic,
  claude_code: providerIcons.claude,
  openai: providerIcons.openAi,
  codex: providerIcons.openAi,
  google: providerIcons.googleGemini,
  gemini_cli: providerIcons.googleGemini,
  openrouter: providerIcons.openRouter,
  vercel: providerIcons.vercel,
  mistral: providerIcons.mistral,
  ollama: providerIcons.ollama,
  lmstudio: providerIcons.lmStudio,
};

const monograms: Record<ProviderId, string> = {
  anthropic: "A",
  claude_code: "C",
  openai: "AI",
  codex: "AI",
  google: "G",
  gemini_cli: "G",
  openrouter: "OR",
  vercel: "▲",
  mistral: "M",
  custom: "{}",
  ollama: "O",
  lmstudio: "LM",
};

const modelOwnerLogos: Partial<Record<string, ProviderId>> = {
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
  mistral: "mistral",
};

export function modelLogo(modelId: string, connectionProvider: ProviderId): ProviderId {
  return modelOwnerLogos[modelOwner(modelId) ?? ""] ?? connectionProvider;
}

export function ProviderLogo({ provider, size = 18 }: { provider: ProviderId; size?: number }) {
  const icon = providerIconFor[provider];
  if (icon) {
    const glyph = Math.round(size * 0.84);
    return (
      <span className="logo logo-glyph" aria-hidden="true" style={{ width: size, height: size }}>
        <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill="currentColor">
          <path d={icon.path} fillRule={icon.fillRule} />
        </svg>
      </span>
    );
  }
  return (
    <span
      className="logo logo-mono"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size < 18 ? 8.5 : 9.5 }}
    >
      {monograms[provider]}
    </span>
  );
}
