import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],

  server: {
    // Hot Module Replacement (HMR) を無効化する設定
    // ブラウザを再読み込み（リロード）せずに、コードを書き換えた部分だけを瞬時に画面へ反映させる開発支援機能
    hmr: false,
    proxy: {
      // Vite は /api で始まる通信を見つけると、それを target に転送。
      "/api": {
        target: "http://127.0.0.1:3000", // 転送先の Rust サーバー
        changeOrigin: true, // 転送先から見た通信元の情報を自然な形に調整する設定
      },
    },
  },
});
