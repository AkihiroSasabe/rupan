import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],

  server: {
    proxy: {
      // Vite は /api で始まる通信を見つけると、それを target に転送。
      "/api": {
        target: "http://127.0.0.1:3000", // 転送先の Rust サーバー
        changeOrigin: true, // 転送先から見た通信元の情報を自然な形に調整する設定
      },
    },
  },
})
