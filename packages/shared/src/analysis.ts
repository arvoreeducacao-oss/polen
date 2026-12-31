import { z } from "zod";

export const analysisLimits = {
  codeChars: 100_000,
  stdoutChars: 200_000,
  errorChars: 50_000,
  images: 8,
  outputs: 5,
  base64Chars: 8_000_000,
} as const;

export const AnalysisFile = z.object({
  fileId: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int(),
});
export type AnalysisFile = z.infer<typeof AnalysisFile>;

export const AnalysisRun = z.object({
  id: z.string(),
  conversationId: z.string(),
  code: z.string().max(analysisLimits.codeChars),
  files: z.array(AnalysisFile),
  timeoutMs: z.number().int().positive(),
});
export type AnalysisRun = z.infer<typeof AnalysisRun>;

const FileName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^/\\]+$/);

export const AnalysisOutputFile = z.object({
  name: FileName,
  mime: z.string().max(120),
  base64: z.string().max(analysisLimits.base64Chars),
});
export type AnalysisOutputFile = z.infer<typeof AnalysisOutputFile>;

export const AnalysisResultBody = z.object({
  stdout: z.string().max(analysisLimits.stdoutChars),
  error: z.string().max(analysisLimits.errorChars).nullable(),
  images: z.array(AnalysisOutputFile).max(analysisLimits.images),
  outputs: z.array(AnalysisOutputFile).max(analysisLimits.outputs),
});
export type AnalysisResultBody = z.infer<typeof AnalysisResultBody>;

export const AnalysisFailureBody = z.object({
  reason: z.enum(["runtime_unavailable", "runtime_slow", "timeout", "crashed"]),
});
export type AnalysisFailureBody = z.infer<typeof AnalysisFailureBody>;

export const analysisToolName = "run_python";

export const AnalysisClaim = z.object({ run: AnalysisRun, token: z.string() });
export type AnalysisClaim = z.infer<typeof AnalysisClaim>;

export const AnalysisAnnouncement = z.object({ id: z.string() });

export const AnalysisRuntime = z.object({ indexUrl: z.string().url().nullable() });
export type AnalysisRuntime = z.infer<typeof AnalysisRuntime>;

export const AnalysisSandboxReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("started") }),
  AnalysisResultBody.extend({ type: z.literal("result") }),
  z.object({ type: z.literal("failed"), reason: z.enum(["runtime_unavailable", "crashed"]) }),
]);
export type AnalysisSandboxReply = z.infer<typeof AnalysisSandboxReply>;
