import { useEffect, useState } from 'react';
import { currentUser, type User } from './api';
import { Lobby } from './Lobby';
import { RoomView } from './RoomView';

function useHashRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  const m = hash.match(/^#\/room\/([\w-]+)/);
  return m ? m[1] : null;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const roomId = useHashRoute();

  useEffect(() => {
    currentUser().then(setUser, (e) => setError(String(e.message ?? e)));
  }, []);

  if (error) return <div className="center">Can't reach the server: {error}</div>;
  if (!user) return <div className="center">Connecting…</div>;
  return roomId ? <RoomView key={roomId} roomId={roomId} user={user} /> : <Lobby user={user} />;
}
