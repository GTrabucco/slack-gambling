import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Only these env vars are exposed to client code (exact names, kept from CRA so
  // Heroku config vars and client/.env need no renaming). Anything else in .env,
  // e.g. REACT_APP_AUTH0_CLIENT_SECRET, is never bundled.
  envPrefix: [
    'REACT_APP_AUTH0_DOMAIN',
    'REACT_APP_AUTH0_CLIENT_ID',
    'REACT_APP_AUTH0_AUDIENCE',
  ],
  server: {
    // Port 3000 matches server.js CORS allowedOrigins and Auth0 localhost callbacks.
    port: 3000,
    strictPort: true,
  },
  preview: {
    port: 3000,
    strictPort: true,
  },
  build: {
    // server.js serves client/build.
    outDir: 'build',
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.js',
  },
});
