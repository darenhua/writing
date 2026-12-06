// Drops and recreates this checkout's own database (the one in POSTGRES_URL),
// then lets the next boot migrate it. For a slot whose branch rewrote a
// migration. Refuses anything not on loopback, so never prod.
// Usage: npm run db:reset
import postgres from 'postgres';
import { assertLoopback } from './test-db';

const url = process.env.POSTGRES_URL ?? '';
assertLoopback(url);
const name = decodeURIComponent(new URL(url).pathname.slice(1));
if (!/^writing_[a-z0-9_]+$/.test(name)) throw new Error(`Refusing to reset "${name}": expected writing_main, writing_slotN or similar.`);
const admin = new URL(url);
admin.pathname = '/postgres';
const sql = postgres(admin.toString(), { max: 1, onnotice: () => {} });
await sql.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
await sql.unsafe(`CREATE DATABASE ${name}`);
await sql.end();
console.log(`Reset ${name}. The next boot applies the migrations.`);
