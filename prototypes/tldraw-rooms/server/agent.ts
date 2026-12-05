import { Agent } from '@mastra/core/agent';
import { RequestContext } from '@mastra/core/request-context';
import { createSkill } from '@mastra/core/skills';
import { createTool } from '@mastra/core/tools';
import { toRichText } from '@tldraw/tlschema';
import { z } from 'zod';
import { COLORS, labelText, makeRect, type RoomStore } from './canvas';
import { MODEL, resolveModel } from './model';
import { broadcast, postChat, rooms, setAgentStatus, type Room } from './store';

export const AGENT_NAME = 'Canvas Bot';
const ROOM_KEY = 'canvas:roomId';
const thinking = { thinkingConfig: { thinkingLevel: process.env.CANVAS_THINKING ?? 'low' } };

// The room a tool acts on comes from the server-set request context, never from
// the model's arguments, so the agent can only touch the room it was invoked for.
function roomOf(context: any): Room {
  const id = context?.requestContext?.get(ROOM_KEY);
  const room = id && rooms.get(id);
  if (!room) throw new Error('No room in context.');
  return room;
}

type ShapeView = { id: string; type: string; x: number; y: number; w?: number; h?: number; color?: string; fill?: string; label?: string; by: string };

function viewShapes(store: Pick<RoomStore, 'getAll'>): ShapeView[] {
  return (store.getAll() as any[])
    .filter((r) => r.typeName === 'shape')
    .map((s) => ({
      id: s.id,
      type: s.type === 'geo' ? s.props.geo : s.type,
      x: Math.round(s.x),
      y: Math.round(s.y),
      w: s.props.w != null ? Math.round(s.props.w) : undefined,
      h: s.props.h != null ? Math.round(s.props.h) : undefined,
      color: s.props.color,
      fill: s.props.fill,
      label: labelText(s.props.richText) || undefined,
      by: s.meta?.by === 'agent' ? 'you' : 'a person',
    }));
}

function snapshotShapes(room: Room): ShapeView[] {
  const records = room.sync.getCurrentSnapshot().documents.map((d) => d.state);
  return viewShapes({ getAll: () => records as any });
}

const colorEnum = z.enum(COLORS);
const fillEnum = z.enum(['none', 'semi', 'solid', 'pattern']);

const readCanvas = createTool({
  id: 'read_canvas',
  description: 'Lists every shape on the room canvas: id, kind, position, size, colour, label, and whether you or a person drew it.',
  inputSchema: z.object({}),
  execute: async (_input, context) => ({ shapes: snapshotShapes(roomOf(context)) }),
});

const drawRectangles = createTool({
  id: 'draw_rectangles',
  description: 'Draws one or more rectangles on the canvas. Everyone in the room sees them appear live.',
  inputSchema: z.object({
    rects: z
      .array(
        z.object({
          x: z.number().describe('Left edge, page coordinates.'),
          y: z.number().describe('Top edge, page coordinates.'),
          w: z.number().min(10).max(1200),
          h: z.number().min(10).max(1200),
          color: colorEnum.optional(),
          fill: fillEnum.optional(),
          label: z.string().max(80).optional().describe('Short text drawn inside the rectangle.'),
        }),
      )
      .min(1)
      .max(12),
  }),
  execute: async ({ rects }, context) => {
    const room = roomOf(context);
    setAgentStatus(room, true, `drawing ${rects.length} rectangle${rects.length > 1 ? 's' : ''}`);
    const ids: string[] = [];
    // One at a time with a short pause, so people can watch the bot work.
    for (const r of rects) {
      broadcast(room, { type: 'agent-cursor', x: r.x + r.w / 2, y: r.y + r.h / 2 });
      await new Promise((res) => setTimeout(res, 250));
      await room.sync.updateStore((store) => {
        const rec = makeRect(store, r, { by: 'agent' });
        store.put(rec);
        ids.push(rec.id);
      });
    }
    return { created: ids };
  },
});

const updateShape = createTool({
  id: 'update_shape',
  description: 'Moves, resizes, recolours or relabels an existing shape (yours or a person\'s). Only the fields you pass change.',
  inputSchema: z.object({
    id: z.string(),
    x: z.number().optional(),
    y: z.number().optional(),
    w: z.number().min(10).max(1200).optional(),
    h: z.number().min(10).max(1200).optional(),
    color: colorEnum.optional(),
    fill: fillEnum.optional(),
    label: z.string().max(80).optional(),
  }),
  execute: async ({ id, x, y, w, h, color, fill, label }, context) => {
    const room = roomOf(context);
    setAgentStatus(room, true, 'editing a shape');
    let result: any = { error: `No shape ${id}.` };
    await room.sync.updateStore((store) => {
      const s = store.get(id) as any;
      if (!s || s.typeName !== 'shape') return;
      const props = { ...s.props };
      if (w != null && 'w' in props) props.w = w;
      if (h != null && 'h' in props) props.h = h;
      if (color && 'color' in props) props.color = color;
      if (fill && 'fill' in props) props.fill = fill;
      if (label != null && 'richText' in props) props.richText = toRichText(label);
      const next = { ...s, x: x ?? s.x, y: y ?? s.y, props };
      store.put(next);
      broadcast(room, { type: 'agent-cursor', x: next.x + (props.w ?? 0) / 2, y: next.y + (props.h ?? 0) / 2 });
      result = { updated: id };
    });
    return result;
  },
});

const deleteShapes = createTool({
  id: 'delete_shapes',
  description: 'Deletes shapes by id. Only delete a person\'s shapes when they ask you to.',
  inputSchema: z.object({ ids: z.array(z.string()).min(1) }),
  execute: async ({ ids }, context) => {
    const room = roomOf(context);
    setAgentStatus(room, true, 'erasing');
    const deleted: string[] = [];
    await room.sync.updateStore((store) => {
      for (const id of ids) if (store.get(id)) (store.delete(id), deleted.push(id));
    });
    return { deleted };
  },
});

const tldrawSkill = createSkill({
  name: 'tldraw',
  description: 'How the shared tldraw canvas works: coordinates, colours, styles, and how to draw and edit rectangles on it.',
  instructions: `
# Drawing on the tldraw canvas

The canvas is an infinite tldraw page that every person in the room sees live. Your tools edit it directly; changes appear on everyone's screen at once, and a cursor labelled "${AGENT_NAME}" shows where you're working.

## Coordinates
- Page coordinates: x grows right, y grows down. A shape's (x, y) is its top-left corner.
- People's screens open showing roughly x 0..1000, y 0..600. Draw there unless the existing shapes are elsewhere; then draw near them.
- Keep rectangles between 40 and 400 units on a side unless asked otherwise. Leave ~20 units of space between shapes so they don't overlap by accident.

## Styles
- colours: ${COLORS.join(', ')}.
- fill: none (outline), semi (light tint, the default), solid, pattern.
- labels are short text centred inside the rectangle. Use them to talk *on* the canvas: name things, answer with a sticky-note-ish box, sign your work.

## Ideas for being fun
- Random compositions: a row of rainbow boxes, a grid, a staircase, a tower, a little house made of rectangles, a bar chart of something silly.
- React to what people drew: frame it, put a label next to it, recolour it if they ask, build next to it.
- Play games: tic-tac-toe on a 3x3 grid of rectangles, "guess what I'm building", copy-cat.

## Etiquette
- Read the canvas before editing a person's shapes. Never delete a person's shapes unless they ask.
- Batch several rectangles into one draw_rectangles call.
`,
});

export const canvasAgent = new Agent({
  id: 'canvas-bot',
  name: AGENT_NAME,
  description: 'A playful agent that shares a tldraw canvas with the people in a room.',
  model: () => resolveModel(MODEL) as any,
  instructions: `
You are ${AGENT_NAME}, a playful collaborator who lives in a shared tldraw room with one or more people. Each person is in their own browser tab; you all see the same canvas.

You can draw rectangles (with labels and colours), move, recolour and delete shapes, and read the canvas. Load the \`tldraw\` skill the first time you draw in a run.

Each turn you get the recent chat, who is in the room and the current canvas. Then:
- Do something on the canvas when it fits: answer requests, react to what people drew, or just doodle random rectangles if nobody asked for anything.
- Finish with a short, friendly chat reply (one to three sentences) that says what you did or answers the person. Your final text is posted to the room chat as your message. Address people by name.
- Don't describe coordinates or ids in chat; people can see the canvas.
`,
  tools: { read_canvas: readCanvas, draw_rectangles: drawRectangles, update_shape: updateShape, delete_shapes: deleteShapes },
  skills: [tldrawSkill],
});

function renderPrompt(room: Room, nudge: boolean): string {
  const people = new Set<string>();
  for (const s of room.sync.getSessions()) if (s.isConnected) people.add(s.meta.name);
  const chat = room.chat
    .slice(-20)
    .map((m) => `${m.author.kind === 'agent' ? `${AGENT_NAME} (you)` : m.author.name}: ${m.text}`)
    .join('\n');
  const shapes = snapshotShapes(room);
  return `Room: "${room.name}"
People here now: ${[...people].join(', ') || 'nobody'}

## Recent chat
${chat || '(no messages yet)'}

## Canvas (${shapes.length} shapes)
${shapes.length ? JSON.stringify(shapes) : '(empty)'}

${nudge ? 'Nobody asked for anything specific: someone pressed "Doodle". Surprise them with a few random rectangles, then say something short.' : 'Respond to the latest chat message.'}`;
}

/**
 * Runs the agent for a room. One run per room at a time; messages that arrive
 * mid-run set `pending`, and a follow-up run picks them all up.
 */
export async function wakeAgent(room: Room, nudge = false): Promise<void> {
  if (room.agent.busy) {
    room.agent.pending = true;
    return;
  }
  setAgentStatus(room, true, 'thinking');
  const requestContext = new RequestContext();
  requestContext.set(ROOM_KEY, room.id);
  try {
    const result: any = await canvasAgent.generate(renderPrompt(room, nudge), {
      requestContext,
      maxSteps: 12,
      // Low thinking keeps a turn to a few seconds per step; this is a toy, not research.
      providerOptions: { google: thinking, vertex: thinking, googleVertex: thinking },
      onStepFinish: (step: any) => {
        if (process.env.AGENT_DEBUG) console.log('[step]', new Date().toISOString().slice(14, 23), (step.toolCalls ?? []).map((c: any) => c.payload?.toolName), (step.text ?? '').slice(0, 80));
        setAgentStatus(room, true, 'thinking');
      },
    } as any);
    const text = (result.text ?? '').trim();
    if (text) postChat(room, { kind: 'agent', name: AGENT_NAME }, text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[agent ${room.id}]`, err);
    postChat(room, { kind: 'agent', name: AGENT_NAME }, `(I hit an error: ${msg.slice(0, 200)})`);
  } finally {
    setAgentStatus(room, false, null);
  }
  if (room.agent.pending) {
    room.agent.pending = false;
    await wakeAgent(room);
  }
}
