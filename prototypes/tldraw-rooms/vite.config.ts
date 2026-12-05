import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = `http://127.0.0.1:${process.env.PORT || 5858}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: process.env.WEB_HOST || '127.0.0.1',
    port: Number(process.env.WEB_PORT) || 5180,
    allowedHosts: true,
    proxy: {
      '/api': api,
      '/connect': { target: api, ws: true },
    },
  },
});
