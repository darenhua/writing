import { registerApiRoute } from '@mastra/core/server';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  findResearch,
  getClarificationDetail,
  getOrCreateUser,
  getResearchLog,
  getUserById,
  listClarifications,
  listResearch,
  findClarification,
  type User,
} from '../db';
import { USERNAME_PATTERN, USERNAME_RULE } from '../identity';
import { SESSION_COOKIE, readSession, sessionValue } from '../session';
import { isField, loginPage, researchListPage, researchPage, storiesPage, storyPage } from './html';

// Only redirect within the dashboard, never to another site.
const safeNext = (next: unknown) =>
  typeof next === 'string' && /^\/(stories|research)(\/\d+)?(\?field=[a-z_]+)?$/.test(next) ? next : '/stories';

async function currentUser(c: Context) {
  const id = readSession(getCookie(c, SESSION_COOKIE));
  return id ? getUserById(id) : null;
}

/** Runs the page for a signed-in user, or sends them to /login and back here afterwards. */
function signedIn(render: (c: Context, user: User) => Promise<Response>) {
  return async (c: Context) => {
    const user = await currentUser(c);
    if (!user) {
      const url = new URL(c.req.url);
      return c.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, 303);
    }
    return render(c, user);
  };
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

const id = (c: Context) => (/^\d+$/.test(c.req.param('id') ?? '') ? Number(c.req.param('id')) : 0);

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

  registerApiRoute('/stories', {
    method: 'GET',
    handler: signedIn(async (c, user) =>
      c.html(storiesPage(user, await listClarifications(user.id), await listResearch(user.id))),
    ),
  }),
  registerApiRoute('/stories/:id', {
    method: 'GET',
    handler: signedIn(async (c, user) => {
      const found = await getClarificationDetail(user.id, id(c));
      if (!found) return c.html(storiesPage(user, await listClarifications(user.id), await listResearch(user.id)), 404);
      return c.html(storyPage(user, found.clarification, found.logs));
    }),
  }),
  registerApiRoute('/research', {
    method: 'GET',
    handler: signedIn(async (c, user) => c.html(researchListPage(user, await listResearch(user.id)))),
  }),
  registerApiRoute('/research/:id', {
    method: 'GET',
    handler: signedIn(async (c, user) => {
      // findResearch only returns runs on this user's own stories.
      const run = await findResearch(user.id, id(c));
      const log = run ? await getResearchLog(run.id) : null;
      const story = run ? await findClarification(user.id, run.clarification_id) : null;
      if (!run || !log || !story) return c.html(researchListPage(user, await listResearch(user.id)), 404);
      const field = c.req.query('field');
      return c.html(researchPage(user, story, log, isField(field) ? field : null));
    }),
  }),

  // Older links (from earlier tool results and sign-in links).
  registerApiRoute('/dashboard', { method: 'GET', handler: async (c) => c.redirect('/stories', 301) }),
  registerApiRoute('/dashboard/clarifications/:id', {
    method: 'GET',
    handler: async (c) => c.redirect(`/stories/${id(c)}`, 301),
  }),
];
