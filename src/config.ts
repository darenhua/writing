// Backend settings that are not secrets.

/** The backend's port. Production sets PORT. */
export const PORT = Number(process.env.PORT) || 4111;

/**
 * The address people open the dashboard (the web frontend) at; sign-in links
 * and the evidence upload URL start with it. Production sets it in
 * pdev-app.json. In dev the frontend runs on WEB_PORT (default 4112) and
 * proxies /api to this backend.
 */
export function publicUrl(): string {
  return (process.env.PUBLIC_URL ?? `http://127.0.0.1:${Number(process.env.WEB_PORT) || 4112}`).replace(/\/$/, '');
}

/** A dashboard path in the frontend: /stories (the home page) or one story, /stories/<id>. */
export const dashboardPath = (clarificationId?: number) => (clarificationId ? `/stories/${clarificationId}` : '/stories');

/** One research run's trace in the frontend. */
export const researchPath = (researchId: number) => `/research/${researchId}`;

/** A link that signs the user in and opens a dashboard page. With username-only accounts this is no weaker than the login form. */
export function dashboardLink(username: string, path = dashboardPath()): string {
  return `${publicUrl()}/api/v1/login?username=${encodeURIComponent(username)}&next=${encodeURIComponent(path)}`;
}

/** Where the writing-chat CLI uploads evidence. */
export const evidenceUrl = () => `${publicUrl()}/api/v1/evidence`;
