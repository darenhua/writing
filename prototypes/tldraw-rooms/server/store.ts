import { randomUUID } from 'node:crypto';
import { TLSocketRoom } from '@tldraw/sync-core';
import type { TLRecord } from '@tldraw/tlschema';
import { schema, seedRoom } from './canvas';

// The whole data model lives in server memory. Restarting the server wipes it.

export type User = { id: string; name: string; color: string; createdAt: number };

export type ChatAuthor = { kind: 'user'; userId: string; name: string; color: string } | { kind: 'agent'; name: string };
export type ChatMessage = { id: string; author: ChatAuthor; text: string; at: number };

/** What the server sends each tab over the sync socket as tldraw custom messages. */
export type ServerEvent =
  | { type: 'chat-backlog'; messages: ChatMessage[] }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'agent-status'; busy: boolean; activity: string | null }
  | { type: 'agent-cursor'; x: number; y: number };

export type SessionMeta = { userId: string; name: string };

export type Room = {
  id: string;
  name: string;
  createdBy: string;
  createdAt: number;
  sync: TLSocketRoom<TLRecord, SessionMeta>;
  chat: ChatMessage[];
  agent: { busy: boolean; activity: string | null; pending: boolean };
};

export const users = new Map<string, User>();
export const rooms = new Map<string, Room>();

const ADJ = ['Swift', 'Quiet', 'Brave', 'Lucky', 'Clever', 'Sunny', 'Mellow', 'Witty'];
const NOUN = ['Otter', 'Falcon', 'Panda', 'Fox', 'Heron', 'Lynx', 'Koala', 'Moose'];
const HUES = ['#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5', '#0c8599', '#e8590c', '#5c940d'];
const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

export function createUser(name?: string): User {
  const u: User = { id: randomUUID(), name: name?.trim() || `${pick(ADJ)} ${pick(NOUN)}`, color: pick(HUES), createdAt: Date.now() };
  users.set(u.id, u);
  return u;
}

export function broadcast(room: Room, event: ServerEvent) {
  for (const s of room.sync.getSessions()) {
    if (s.isConnected) room.sync.sendCustomMessage(s.sessionId, event);
  }
}

export function setAgentStatus(room: Room, busy: boolean, activity: string | null) {
  room.agent.busy = busy;
  room.agent.activity = activity;
  broadcast(room, { type: 'agent-status', busy, activity });
}

export function postChat(room: Room, author: ChatAuthor, text: string): ChatMessage {
  const message: ChatMessage = { id: randomUUID(), author, text, at: Date.now() };
  room.chat.push(message);
  if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
  broadcast(room, { type: 'chat', message });
  return message;
}

export async function createRoom(name: string, createdBy: string): Promise<Room> {
  const id = randomUUID().slice(0, 8);
  const room: Room = {
    id,
    name: name.trim() || 'Untitled room',
    createdBy,
    createdAt: Date.now(),
    chat: [],
    agent: { busy: false, activity: null, pending: false },
    sync: new TLSocketRoom<TLRecord, SessionMeta>({
      schema,
      // Late joiners get the chat and agent state once their handshake is done;
      // sends before this point can be lost.
      onSessionConnected: (sync, { sessionId }) => {
        sync.sendCustomMessage(sessionId, { type: 'chat-backlog', messages: room.chat } satisfies ServerEvent);
        sync.sendCustomMessage(sessionId, { type: 'agent-status', busy: room.agent.busy, activity: room.agent.activity } satisfies ServerEvent);
      },
    }),
  };
  await seedRoom(room.sync);
  rooms.set(id, room);
  return room;
}

export function roomSummary(room: Room) {
  const present = new Map<string, string>();
  for (const s of room.sync.getSessions()) if (s.isConnected) present.set(s.meta.userId, s.meta.name);
  const shapes = room.sync.getCurrentSnapshot().documents.filter((d) => d.state.typeName === 'shape').length;
  return {
    id: room.id,
    name: room.name,
    createdBy: users.get(room.createdBy)?.name ?? 'unknown',
    createdAt: room.createdAt,
    shapes,
    people: [...present.values()],
    agentBusy: room.agent.busy,
  };
}
