import { fileURLToPath, URL } from 'node:url'
  import { defineConfig } from 'vite'
  import react from '@vitejs/plugin-react'
  import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      // Windows 排除端口段是动态漂移的(曾覆盖 5098-5197,后漂到 5104-5203),
      // 5173/5200 都被套进去绑定时报 EACCES。5600 位于空闲段中部,远离后端端口。
      port: 5600,
      strictPort: true,
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
  })