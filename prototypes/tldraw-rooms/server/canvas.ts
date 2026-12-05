import { TLSocketRoom } from '@tldraw/sync-core';
import {
  createShapeId,
  createTLSchema,
  DocumentRecordType,
  PageRecordType,
  TLDOCUMENT_ID,
  toRichText,
  type TLRecord,
} from '@tldraw/tlschema';
import { getIndexAbove, type IndexKey } from '@tldraw/utils';

export const schema = createTLSchema();

export const COLORS = [
  'black', 'grey', 'light-violet', 'violet', 'blue', 'light-blue', 'yellow',
  'orange', 'green', 'light-green', 'light-red', 'red', 'white',
] as const;
export type Color = (typeof COLORS)[number];

export type RoomStore = Parameters<Parameters<TLSocketRoom<TLRecord, any>['updateStore']>[0]>[0];

/** Puts the document and first page into a fresh room, if they aren't there yet. */
export async function seedRoom(room: TLSocketRoom<TLRecord, any>) {
  await room.updateStore((store) => {
    if (!store.get(TLDOCUMENT_ID)) store.put(DocumentRecordType.create({ id: TLDOCUMENT_ID }));
    if (!store.getAll().some((r) => r.typeName === 'page')) {
      store.put(PageRecordType.create({ id: PageRecordType.createId('page'), name: 'Page 1', index: 'a1' as IndexKey }));
    }
  });
}

export function pageId(store: RoomStore) {
  const pages = store.getAll().filter((r) => r.typeName === 'page') as any[];
  pages.sort((a, b) => (a.index < b.index ? -1 : 1));
  if (!pages[0]) throw new Error('Room has no page.');
  return pages[0].id as string;
}

function topIndex(store: RoomStore, parentId: string): IndexKey | null {
  let top: IndexKey | null = null;
  for (const r of store.getAll() as any[]) {
    if (r.typeName === 'shape' && r.parentId === parentId && (top === null || r.index > top)) top = r.index;
  }
  return top;
}

export type RectInput = { x: number; y: number; w: number; h: number; color?: Color; fill?: 'none' | 'semi' | 'solid' | 'pattern'; label?: string };

/** A complete geo-rectangle record: put() validates the whole thing. */
export function makeRect(store: RoomStore, r: RectInput, meta: Record<string, string> = {}): TLRecord {
  const parentId = pageId(store);
  return schema.types.shape.create({
    id: createShapeId(),
    type: 'geo',
    x: r.x,
    y: r.y,
    rotation: 0,
    index: getIndexAbove(topIndex(store, parentId)),
    parentId,
    isLocked: false,
    opacity: 1,
    meta,
    props: {
      geo: 'rectangle',
      dash: 'draw',
      url: '',
      w: Math.max(1, r.w),
      h: Math.max(1, r.h),
      growY: 0,
      scale: 1,
      flipX: false,
      flipY: false,
      labelColor: 'black',
      color: r.color ?? 'blue',
      fill: r.fill ?? 'semi',
      size: 'm',
      font: 'draw',
      align: 'middle',
      verticalAlign: 'middle',
      richText: toRichText(r.label ?? ''),
    },
  } as any) as TLRecord;
}

/** Plain text of a shape's rich-text label, for showing the canvas to the agent. */
export function labelText(rt: any): string {
  if (!rt) return '';
  const out: string[] = [];
  const walk = (n: any) => {
    if (n.text) out.push(n.text);
    (n.content ?? []).forEach(walk);
  };
  walk(rt);
  return out.join(' ').trim();
}
