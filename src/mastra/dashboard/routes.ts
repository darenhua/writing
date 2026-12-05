import { registerApiRoute } from '@mastra/core/server';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getClarificationDetail, getOrCreateUser, getUserById, listClarifications } from '../db';
import { USERNAME_PATTERN, USERNAME_RULE } from '../identity';
import { SESSION_COOKIE, readSession, sessionValue } from '../session';
import { clarificationPage, dashboardPage, isField, loginPage } from './html';

// Only redirect within the dashboard, never to another site.
const safeNext = (next: unknown) =>
  typeof next === 'string' && /^\/dashboard(\/[\w/-]*)?$/.test(next) ? next : '/dashboard';

async function currentUser(c: Context) {
  const id = readSession(getCookie(c, SESSION_COOKIE));
  return id ? getUserById(id) : null;
}

async function signIn(c: Context, rawUsername: unknown, next: string) {
  const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
  if (!USERNAME_PATTERN.test(username)) {
    return c.html(loginPage({ error: USERNAME_RULE, username, next }), 400);
  }
  const user = await getOrCreateUser(username);
  setCookie(c, SESSION_COOKIE, sessionValue(user.id), {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 90,
    secure: c.req.url.startsWith('https://') || c.req.header('x-forwarded-proto') === 'https',
  });
  return c.redirect(next, 303);
}

export const dashboardRoutes = [
  registerApiRoute('/login', {
    method: 'GET',
    handler: async (c) => {
      const next = safeNext(c.req.query('next'));
      const username = c.req.query('username');
      // A link from the MCP server (?username=...) signs in directly.
      if (username) return signIn(c, username, next);
      if (await currentUser(c)) return c.redirect(next, 303);
      return c.html(loginPage({ next }));
    },
  }),
  registerApiRoute('/login', {
    method: 'POST',
    handler: async (c) => {
      const body = await c.req.parseBody();
      return signIn(c, body.username, safeNext(body.next));
    },
  }),
  registerApiRoute('/logout', {
    method: 'POST',
    handler: async (c) => {
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return c.redirect('/login', 303);
    },
  }),
  registerApiRoute('/dashboard', {
    method: 'GET',
    handler: async (c) => {
      const user = await currentUser(c);
      if (!user) return c.redirect('/login', 303);
      return c.html(dashboardPage(user, await listClarifications(user.id)));
    },
  }),
  registerApiRoute('/dashboard/clarifications/:id', {
    method: 'GET',
    handler: async (c) => {
      const user = await currentUser(c);
      if (!user) return c.redirect(`/login?next=${encodeURIComponent(c.req.path)}`, 303);
      const found = /^\d+$/.test(c.req.param('id')) ? await getClarificationDetail(user.id, Number(c.req.param('id'))) : null;
      if (!found) return c.html(dashboardPage(user, await listClarifications(user.id)), 404);
      const field = c.req.query('field');
      return c.html(clarificationPage(user, found.clarification, found.logs, isField(field) ? field : null));
    },
  }),
];
