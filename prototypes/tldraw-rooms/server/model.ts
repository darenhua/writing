import { createVertex } from '@ai-sdk/google-vertex';

// Copied from the writing server's src/mastra/agent/model.ts so this prototype
// stays independent. MODEL defaults to the parent repo's MASTER_MODEL.
//   vertex/<model>  -> Vertex AI (GOOGLE_VERTEX_API_KEY + GOOGLE_VERTEX_PROJECT, or ADC)
//   anything else   -> a Mastra model string, e.g. anthropic/claude-opus-5-5
export const MODEL = process.env.CANVAS_MODEL ?? process.env.MASTER_MODEL ?? 'vertex/gemini-4-neon';

export function resolveModel(spec: string): unknown {
  if (!spec.startsWith('vertex/')) return spec;
  const modelId = spec.slice('vertex/'.length);
  const location = process.env.GOOGLE_VERTEX_LOCATION ?? 'global';
  const project = process.env.GOOGLE_VERTEX_PROJECT;
  const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
  const baseURL =
    process.env.GOOGLE_VERTEX_API_KEY && project
      ? `https://${host}/v1/projects/${project}/locations/${location}/publishers/google`
      : undefined;
  return createVertex({ location, baseURL })(modelId);
}
