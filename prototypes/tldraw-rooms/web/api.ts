// Shapes the server sends; kept in sync by hand with server/store.ts.
export type User = { id: string; name: string; color: string };
export type ChatAuthor = { kind: 'user'; userId: string; name: string; color: string } | { kind: 'agent'; name: string };
export type ChatMessage = { id: string; author: ChatAuthor; text: string; at: number };
export type RoomSummary = { id: string; name: string; createdBy: string; createdAt: number; shapes: number; people: string[]; agentBusy: boolean };
export type ServerEvent =
  | { type: 'chat-backlog'; messages: ChatMessage[] }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'agent-status'; busy: boolean; activity: string | null }
  | { type: 'agent-cursor'; x: number; y: number };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? res.statusText), { status: res.status });
  return data as T;
}

// Each browser tab is its own user: sessionStorage is per tab, so a new tab
// (or a duplicated one, after its first reload) gets a fresh identity.
const KEY = 'canvas-rooms:user';
export async function currentUser(): Promise<User> {
  const saved = sessionStorage.getItem(KEY);
  if (saved) {
    const u = JSON.parse(saved) as User;
    // The server keeps users in memory; after a restart, make a new one.
    const live = await call<User>('GET', `/api/users/${u.id}`).catch(() => null);
    if (live) return live;
  }
  const u = await call<User>('POST', '/api/users', {});
  sessionStorage.setItem(KEY, JSON.stringify(u));
  return u;
}

export const api = {
  listRooms: () => call<RoomSummary[]>('GET', '/api/rooms'),
  getRoom: (id: string) => call<RoomSummary>('GET', `/api/rooms/${id}`),
  createRoom: (name: string, userId: string) => call<RoomSummary>('POST', '/api/rooms', { name, userId }),
  chat: (roomId: string, userId: string, text: string) => call<ChatMessage>('POST', `/api/rooms/${roomId}/chat`, { userId, text }),
  doodle: (roomId: string, userId: string) => call<{ ok: true }>('POST', `/api/rooms/${roomId}/doodle`, { userId }),
};

export function syncUri(roomId: string, userId: string) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/connect/${roomId}?userId=${encodeURIComponent(userId)}`;
}
