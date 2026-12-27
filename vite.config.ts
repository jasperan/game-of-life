import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // relative, so the build also works below a path such as GitHub Pages gives a project
  base: './',
  server: { host: '127.0.0.1', port: 5199 },
  preview: { host: '127.0.0.1', port: 5199 },
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'] },
});
