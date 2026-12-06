import type { IncomingMessage } from 'node:http';
import { USERNAME_PATTERN, USERNAME_RULE, getOrCreateUser, type User } from '../domain';

// MCP identity, V1: no passwords. A user types a username once, either as the
// X-Username header in their Claude Code MCP config (preferred) or as a tool
// argument. Every query is then scoped to that user's id.

export const USERNAME_HEADER = 'x-username';

/** Turns the X-Username header into the request's MCP authInfo, which tools see as context.mcp.extra.authInfo. */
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
  if (!USERNAME_PATTERN.test(username)) throw new Error(USERNAME_RULE);
  const user = await getOrCreateUser(username);
  return { ...user, source: fromHeader ? 'header' : 'argument' };
}
