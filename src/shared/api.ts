import { z } from 'zod';
import { CLARIFICATION_STATUSES, EVENT_ACTORS, EVENT_KINDS, FIELDS, RESEARCH_STATUSES } from './vocabulary';

// The REST API's wire contract (/api/v1). The backend validates requests and
// responses against these schemas; the frontend imports the types. Rows never
// go out as stored: these shapes leave out user ids and evidence tokens.

export const API_PREFIX = '/api/v1';

const field = z.enum(FIELDS);
const timestamp = z.string();

export const UsernameRequest = z.object({ username: z.string().trim() });

export const User = z.object({ id: z.number(), username: z.string(), created_at: timestamp });
export const MeResponse = z.object({ user: User });

export const ClarificationSummary = z.object({
  id: z.number(),
  title: z.string(),
  status: z.enum(CLARIFICATION_STATUSES),
  created_at: timestamp,
  updated_at: timestamp,
});
export const ClarificationList = z.object({ clarifications: z.array(ClarificationSummary) });

export const ResearchEvent = z.object({
  id: z.number(),
  seq: z.number(),
  actor: z.enum(EVENT_ACTORS),
  kind: z.enum(EVENT_KINDS),
  field: field.nullable(),
  content: z.string(),
  /** Parsed JSON: { name, args } for tool calls, { name, result, isError } for results, { question_id } for answers. */
  data: z.unknown().nullable(),
  created_at: timestamp,
});

export const Evidence = z.object({
  id: z.number(),
  /** The answer this copy is attached to, or null when unattached. One evidence id can appear under several answers. */
  event_id: z.number().nullable(),
  session_id: z.string(),
  message_role: z.enum(['user', 'assistant']),
  message_timestamp: z.string().nullable(),
  content: z.string(),
  created_at: timestamp,
});

export const ResearchRun = z.object({
  id: z.number(),
  field: field.nullable(),
  status: z.enum(RESEARCH_STATUSES),
  created_at: timestamp,
  events: z.array(ResearchEvent),
  evidence: z.array(Evidence),
});

export const ClarificationDetail = z.object({
  clarification: ClarificationSummary.extend({
    fields: z.object(Object.fromEntries(FIELDS.map((f) => [f, z.string().nullable()])) as Record<(typeof FIELDS)[number], z.ZodNullable<z.ZodString>>),
    report: z.string().nullable(),
  }),
  runs: z.array(ResearchRun),
});

export const EvidenceUpload = z.object({
  token: z.string().min(1),
  messages: z
    .array(
      z.object({
        session_id: z.string().min(1).max(100),
        message_uuid: z.string().min(1).max(100),
        message_role: z.enum(['user', 'assistant']),
        message_timestamp: z.string().max(40).nullish(),
        content: z.string().min(1).max(50_000),
      }),
    )
    .min(1)
    .max(50),
});
export const EvidenceUploaded = z.object({
  research_id: z.number(),
  evidence: z.array(z.object({ id: z.number(), message_uuid: z.string() })),
});

export const ApiError = z.object({ error: z.string(), issues: z.array(z.unknown()).optional() });

export type User = z.infer<typeof User>;
export type MeResponse = z.infer<typeof MeResponse>;
export type ClarificationSummary = z.infer<typeof ClarificationSummary>;
export type ClarificationList = z.infer<typeof ClarificationList>;
export type ResearchEvent = z.infer<typeof ResearchEvent>;
export type Evidence = z.infer<typeof Evidence>;
export type ResearchRun = z.infer<typeof ResearchRun>;
export type ClarificationDetail = z.infer<typeof ClarificationDetail>;
export type EvidenceUpload = z.infer<typeof EvidenceUpload>;
export type EvidenceUploaded = z.infer<typeof EvidenceUploaded>;
export type ApiError = z.infer<typeof ApiError>;
