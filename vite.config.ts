import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";

// GitHub Pages는 /<저장소 이름>/ 아래에서 서비스된다. 배포 워크플로가 BASE_PATH를 넘긴다.
export default defineConfig({
  base: process.env.BASE_PATH ?? "./",
  plugins: [preact()],
  worker: { format: "es" },
  build: { target: "es2022" },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
  },
});
