import { useEffect, useState } from 'react';
import { api, type RoomSummary, type User } from './api';

export function Lobby({ user }: { user: User }) {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => api.listRooms().then((r) => alive && setRooms(r)).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const room = await api.createRoom(name, user.id);
      location.hash = `#/room/${room.id}`;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lobby">
      <header>
        <h1>Canvas Rooms</h1>
        <p className="muted">
          You are <b style={{ color: user.color }}>{user.name}</b> in this tab. Open another tab to be someone else.
        </p>
      </header>

      <form className="create" onSubmit={create}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Room name" maxLength={60} />
        <button disabled={busy}>Create room</button>
      </form>

      <h2>Rooms</h2>
      {rooms === null ? (
        <p className="muted">Loading…</p>
      ) : rooms.length === 0 ? (
        <p className="muted">No rooms yet. Create one above.</p>
      ) : (
        <ul className="rooms">
          {rooms.map((r) => (
            <li key={r.id}>
              <a href={`#/room/${r.id}`}>
                <span className="room-name">{r.name}</span>
                <span className="muted">
                  {r.shapes} shape{r.shapes === 1 ? '' : 's'} · {r.people.length ? r.people.join(', ') : 'empty'}
                  {r.agentBusy ? ' · bot working' : ''}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
