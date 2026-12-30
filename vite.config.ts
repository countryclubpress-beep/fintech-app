import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Allow only the preview hostname given to this process (set by the environment).
// No hostname is hard-coded in this file.
const extraHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);
const allowedHosts = extraHosts.length > 0 ? extraHosts : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    ...(allowedHosts ? { allowedHosts } : {}),
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    ...(allowedHosts ? { allowedHosts } : {}),
  },
});
