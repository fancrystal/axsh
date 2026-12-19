import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/admin/' : '/',
  publicDir: command === 'serve' ? fileURLToPath(new URL('../h5/public', import.meta.url)) : 'public',
  plugins: [vue()],
  server: {
    fs: { allow: [fileURLToPath(new URL('.', import.meta.url)), fileURLToPath(new URL('../shared', import.meta.url))] },
    proxy: { '/api': { target: 'http://127.0.0.1:3200' } }
  }
}))
