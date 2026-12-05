import { useSync } from '@tldraw/sync';
import { useEffect, useMemo, useRef, useState } from 'react';
import { atom, Tldraw, useEditor, useValue, type TLAssetStore, type TLComponents } from 'tldraw';
import { api, syncUri, type ChatMessage, type RoomSummary, type ServerEvent, type User } from './api';

// Where the bot is "pointing", in page coordinates. Set from server messages,
// drawn by AgentCursor inside the canvas.
const agentCursor = atom<{ x: number; y: number; at: number } | null>('agentCursor', null);

// Rectangles need no assets; pasted images are kept inline as data URLs.
const assets: TLAssetStore = {
  upload: async (_asset, file) => ({
    src: await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result as string);
      r.onerror = rej;
      r.readAsDataURL(file);
    }),
  }),
  resolve: (asset) => asset.props.src,
};

function AgentCursor() {
  const editor = useEditor();
  const p = useValue(
    'agent cursor',
    () => {
      const c = agentCursor.get();
      return c ? editor.pageToViewport(c) : null;
    },
    [editor],
  );
  if (!p) return null;
  return (
    <div className="agent-cursor" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
      <svg width="18" height="18" viewBox="0 0 18 18">
        <path d="M1 1 L1 15 L5 11 L8 17 L10 16 L7 10 L13 10 Z" fill="#7048e8" stroke="white" strokeWidth="1.2" />
      </svg>
      <span>Canvas Bot</span>
    </div>
  );
}

const components: TLComponents = { InFrontOfTheCanvas: AgentCursor };

export function RoomView({ roomId, user }: { roomId: string; user: User }) {
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [missing, setMissing] = useState(false);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [agent, setAgent] = useState<{ busy: boolean; activity: string | null }>({ busy: false, activity: null });

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.getRoom(roomId).then(
        (r) => alive && setRoom(r),
        (e) => alive && e.status === 404 && setMissing(true),
      );
    load();
    const t = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
      agentCursor.set(null);
    };
  }, [roomId]);

  // Server events arrive as tldraw custom messages on the sync socket.
  const onEvent = useRef<(e: ServerEvent) => void>(() => {});
  onEvent.current = (e) => {
    if (e.type === 'chat-backlog') setChat(e.messages);
    else if (e.type === 'chat') setChat((c) => (c.some((m) => m.id === e.message.id) ? c : [...c, e.message]));
    else if (e.type === 'agent-status') setAgent({ busy: e.busy, activity: e.activity });
    else if (e.type === 'agent-cursor') agentCursor.set({ x: e.x, y: e.y, at: Date.now() });
  };

  // Options stay referentially stable so chat re-renders don't reconnect the store.
  const syncOpts = useMemo(
    () => ({
      uri: syncUri(roomId, user.id),
      assets,
      userInfo: { id: user.id, name: user.name, color: user.color },
      onCustomMessageReceived: (data: any) => onEvent.current(data as ServerEvent),
    }),
    [roomId, user.id, user.name, user.color],
  );
  const store = useSync(syncOpts);

  if (missing) {
    return (
      <div className="center">
        <p>This room doesn't exist (the server keeps rooms in memory, so a restart clears them).</p>
        <a href="#/">Back to rooms</a>
      </div>
    );
  }

  return (
    <div className="room">
      <header className="room-bar">
        <a href="#/">← Rooms</a>
        <b>{room?.name ?? '…'}</b>
        <span className="muted">
          {room?.people.length ? `Here: ${room.people.join(', ')}` : ''}
        </span>
        <span className="spacer" />
        <span className="muted">
          You: <b style={{ color: user.color }}>{user.name}</b>
        </span>
      </header>
      <div className="room-body">
        <div className="canvas">
          {store.status === 'error' ? (
            <div className="center">Sync error: {String(store.error?.message ?? store.error)}</div>
          ) : (
            <Tldraw store={store} components={components} />
          )}
        </div>
        <ChatPanel roomId={roomId} user={user} messages={chat} agent={agent} />
      </div>
    </div>
  );
}

function ChatPanel({
  roomId,
  user,
  messages,
  agent,
}: {
  roomId: string;
  user: User;
  messages: ChatMessage[];
  agent: { busy: boolean; activity: string | null };
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length, agent.busy]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    setError(null);
    await api.chat(roomId, user.id, t).catch((err) => setError(err.message));
  }

  return (
    <aside className="chat">
      <div className="chat-head">
        <b>Chat</b>
        <button
          className="ghost"
          disabled={agent.busy}
          onClick={() => api.doodle(roomId, user.id).catch((err) => setError(err.message))}
          title="Ask the bot to draw something unprompted"
        >
          🎲 Doodle
        </button>
      </div>
      <div className="chat-list" ref={list}>
        {messages.length === 0 && <p className="muted">Say hi. Canvas Bot reads the chat and draws on the canvas.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.author.kind}${m.author.kind === 'user' && m.author.userId === user.id ? ' mine' : ''}`}>
            <span className="who" style={m.author.kind === 'user' ? { color: m.author.color } : undefined}>
              {m.author.kind === 'agent' ? '🤖 ' : ''}
              {m.author.name}
            </span>
            <span className="text">{m.text}</span>
          </div>
        ))}
        {agent.busy && <div className="typing">🤖 Canvas Bot is {agent.activity ?? 'thinking'}…</div>}
      </div>
      {error && <div className="error">{error}</div>}
      <form onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the room and the bot…" />
        <button>Send</button>
      </form>
    </aside>
  );
}
