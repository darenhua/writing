import { PostHog } from 'posthog-node';

// Product events for the learning loop (PRIMARY-SPEC "PostHog and the database").
// Metrics and ids only: never sentence text, evidence or prompts. A no-op without
// POSTHOG_API_KEY, so dev and tests send nothing. distinct_id is the username.

let client: PostHog | null | undefined;
function ph(): PostHog | null {
  if (client === undefined) {
    const key = process.env.POSTHOG_API_KEY;
    client = key ? new PostHog(key, { host: process.env.POSTHOG_HOST || 'https://us.i.posthog.com', flushAt: 20, flushInterval: 5000 }) : null;
  }
  return client;
}

export type LearningEvent =
  | 'jev_judgement'
  | 'sentence_accepted'
  | 'user_edit'
  | 'variant_swap'
  | 'reflection_requested'
  | 'eval_run_completed'
  | 'playbook_merged'
  | 'batch_abandoned'
  | 'playbook_rolled_back';

/** Fire-and-forget. `props` must hold only ids, numbers, booleans and short labels. */
export function track(username: string, event: LearningEvent, props: Record<string, string | number | boolean | null | Record<string, number>> = {}) {
  ph()?.capture({
    distinctId: username,
    event,
    properties: { environment: process.env.WRITING_ENVIRONMENT || (process.env.NODE_ENV === 'production' ? 'production' : 'dev'), ...props },
  });
}

export async function flushTracking() {
  await ph()?.shutdown();
}
