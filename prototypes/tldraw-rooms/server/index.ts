import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer } from 'ws';
import { wakeAgent } from './agent';
import { MODEL } from './model';
import { createRoom, createUser, postChat, roomSummary, rooms, users } from './store';

const PORT = Number(process.env.PORT) || 5858;

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  try {
    if (parts[0] !== 'api') return send(res, 404, { error: 'Not found' });

    // POST /api/users  -> a new user for this browser tab
    if (req.method === 'POST' && parts[1] === 'users' && parts.length === 2) {
      const { name } = await body(req);
      return send(res, 201, createUser(typeof name === 'string' ? name.slice(0, 40) : undefined));
    }
    // GET /api/users/:id
    if (req.method === 'GET' && parts[1] === 'users' && parts[2]) {
      const u = users.get(parts[2]);
      return u ? send(res, 200, u) : send(res, 404, { error: 'Unknown user' });
    }
    // GET /api/rooms
    if (req.method === 'GET' && parts[1] === 'rooms' && parts.length === 2) {
      return send(res, 200, [...rooms.values()].sort((a, b) => b.createdAt - a.createdAt).map(roomSummary));
    }
    // POST /api/rooms {name, userId}
    if (req.method === 'POST' && parts[1] === 'rooms' && parts.length === 2) {
      const { name, userId } = await body(req);
      if (!users.has(userId)) return send(res, 401, { error: 'Unknown user' });
      const room = await createRoom(String(name ?? '').slice(0, 60), userId);
      return send(res, 201, roomSummary(room));
    }
    const room = parts[1] === 'rooms' && parts[2] ? rooms.get(parts[2]) : undefined;
    if (parts[1] === 'rooms' && parts[2] && !room) return send(res, 404, { error: 'Unknown room' });
    // GET /api/rooms/:id
    if (req.method === 'GET' && room && parts.length === 3) return send(res, 200, roomSummary(room));
    // POST /api/rooms/:id/chat {userId, text}
    if (req.method === 'POST' && room && parts[3] === 'chat') {
      const { userId, text } = await body(req);
      const user = users.get(userId);
      if (!user) return send(res, 401, { error: 'Unknown user' });
      const t = String(text ?? '').trim().slice(0, 2000);
      if (!t) return send(res, 400, { error: 'Empty message' });
      const message = postChat(room, { kind: 'user', userId: user.id, name: user.name, color: user.color }, t);
      void wakeAgent(room);
      return send(res, 201, message);
    }
    // POST /api/rooms/:id/doodle {userId}  -> agent draws something unprompted
    if (req.method === 'POST' && room && parts[3] === 'doodle') {
      const { userId } = await body(req);
      if (!users.has(userId)) return send(res, 401, { error: 'Unknown user' });
      void wakeAgent(room, true);
      return send(res, 202, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

// WS /connect/:roomId?sessionId=...&userId=...  -> the tldraw sync socket for a room
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const [, prefix, roomId] = url.pathname.split('/');
  const room = prefix === 'connect' ? rooms.get(roomId) : undefined;
  const user = users.get(url.searchParams.get('userId') ?? '');
  const sessionId = url.searchParams.get('sessionId');
  if (!room || !user || !sessionId) {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    room.sync.handleSocketConnect({ sessionId, socket: ws as any, meta: { userId: user.id, name: user.name } });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`tldraw-rooms server on http://127.0.0.1:${PORT}  (model: ${MODEL})`);
});
