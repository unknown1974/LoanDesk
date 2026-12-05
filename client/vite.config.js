import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  base: loadEnv(mode, process.cwd()).VITE_ROUTER_MODE === 'hash' ? './' : '/',
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:5000' } },
}));
