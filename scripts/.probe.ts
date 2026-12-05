import { createVertex } from '@ai-sdk/google-vertex';
const project = process.env.GOOGLE_VERTEX_PROJECT;
const model = process.argv[2] ?? 'gemini-4-neon';
const tc = process.argv[3] ? JSON.parse(process.argv[3]) : { includeThoughts: true };
const vertex = createVertex({ baseURL: `https://${process.env.LOC ? process.env.LOC + "-" : ""}aiplatform.googleapis.com/v1/projects/${project}/locations/${process.env.LOC ?? "global"}/publishers/google`,
  fetch: async (u: any, init: any) => { const t = Date.now(); const r = await fetch(u, init); console.log(`  HTTP ${r.status} ${Date.now()-t}ms`); return r; } });
const t0 = Date.now();
try {
const r: any = await (vertex(model) as any).doGenerate({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'What is 17*3? Just the number.' }] }], providerOptions: { vertex: { thinkingConfig: tc } } });
const text = r.content.filter((c:any)=>c.type==='text').map((c:any)=>c.text).join(''); const reas = r.content.filter((c:any)=>c.type==='reasoning').map((c:any)=>c.text).join('');
console.log(model, JSON.stringify(tc), JSON.stringify(text), Date.now()-t0, 'ms', 'reasoning chars:', reas.length, JSON.stringify(r.usage));
} catch (e: any) { console.log(model, 'ERR', e.statusCode, e.message?.slice(0,120), Date.now()-t0); }
