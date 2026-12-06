import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/domain/db/schema.ts',
  out: './drizzle',
  // Generating needs no database; studio does.
  dbCredentials: { url: process.env.POSTGRES_URL ?? 'postgres://writing:writing@127.0.0.1:55440/writing_main' },
  strict: true,
  verbose: true,
});
