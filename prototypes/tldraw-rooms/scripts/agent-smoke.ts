// Headless check: a room, one chat message, one real agent run, shapes on the canvas.
// Usage: npx tsx --env-file=../../.env scripts/agent-smoke.ts
import { wakeAgent } from '../server/agent';
import { createRoom, createUser, postChat } from '../server/store';

const user = createUser('Tester');
const room = await createRoom('smoke', user.id);
postChat(room, { kind: 'user', userId: user.id, name: user.name, color: user.color }, 'Hi! Draw three rectangles in a row: red, green, blue, labelled 1 2 3.');
const t0 = Date.now();
await wakeAgent(room);
const shapes = room.sync.getCurrentSnapshot().documents.map((d) => d.state as any).filter((r) => r.typeName === 'shape');
console.log(`agent run: ${Date.now() - t0} ms`);
console.log('shapes:', shapes.map((s) => `${s.props.color}@${Math.round(s.x)},${Math.round(s.y)} ${s.props.w}x${s.props.h}`).join(' | '));
console.log('chat:', room.chat.map((m) => `${m.author.name}: ${m.text}`).join('\n      '));
process.exit(shapes.length >= 3 ? 0 : 1);
