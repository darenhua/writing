import type { IncomingMessage } from 'node:http';
import { getOrCreateUser, type User } from './db';

// V1 identity: no passwords. A user types a username once, either as the
// X-Username header in their Claude Code MCP config (preferred) or as a tool
// argument. Every query is then scoped to that user's id.

export const USERNAME_HEADER = 'x-username';
export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{2,32}$/;
export const USERNAME_RULE = 'Usernames are 2 to 32 characters: letters, digits, "_" or "-".';

/** server.mcpOptions.setRequestAuth: turns the X-Username header into MCP authInfo. */
export function setRequestAuthFromHeader(req: IncomingMessage & { auth?: unknown }) {
  const raw = req.headers[USERNAME_HEADER];
  const username = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (username) req.auth = { token: '', clientId: username, scopes: [] };
}

export type Identity = User & { source: 'header' | 'argument' };

/**
 * Resolves the caller. The header wins over the argument, so a model can't
 * switch users by passing a different username once the header is set.
 */
export async function resolveUser(context: any, usernameArg?: string): Promise<Identity> {
  const authInfo = context?.mcp?.extra?.authInfo ?? context?.requestContext?.get?.('authInfo');
  const fromHeader: string | undefined = authInfo?.clientId || undefined;
  const username = (fromHeader ?? usernameArg)?.trim();
  if (!username) {
    throw new Error(
      'No username. Ask the user which username to use and pass it as `username`, ' +
        'or add the header `X-Username: <name>` to this MCP server in the Claude Code config.',
    );
  }
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error(USERNAME_RULE);
  }
  const user = await getOrCreateUser(username);
  return { ...user, source: fromHeader ? 'header' : 'argument' };
}

/** Base URL people open in a browser. Set PUBLIC_URL when the server is behind a proxy. */
export function publicUrl(): string {
  return (process.env.PUBLIC_URL ?? `http://127.0.0.1:${Number(process.env.PORT) || 4111}`).replace(/\/$/, '');
}

/** A link that signs the user in to the dashboard. With username-only accounts this is no weaker than the login form. */
export function dashboardLink(username: string, path = '/dashboard'): string {
  return `${publicUrl()}/login?username=${encodeURIComponent(username)}&next=${encodeURIComponent(path)}`;
}
