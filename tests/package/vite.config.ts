import { yresonance } from '@yresonance-dev/core/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [yresonance({ authUi: 'auth-ui.ts', appName: 'Acme Reports' })],
});
