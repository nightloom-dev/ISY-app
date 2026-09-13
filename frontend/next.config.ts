import path from "node:path";
import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://localhost:3000";

const nextConfig: NextConfig = {
  // Контейнерный рантайм: standalone кладёт в .next/standalone минимальный
  // сервер вместе с трассированными зависимостями, без всего node_modules.
  output: "standalone",
  // Монорепо: без явного корня Next трассирует от frontend/ и теряет
  // workspace-зависимости, поднятые в корневой node_modules.
  outputFileTracingRoot: path.join(import.meta.dirname, ".."),
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API_URL}/api/:path*` },
      { source: "/auth/:path*", destination: `${API_URL}/auth/:path*` },
      { source: "/healthz", destination: `${API_URL}/healthz` },
      // Ссылка на отчёт из комментария в PR: бэкенд отвечает 302 на /pr/:id.
      // Без этого правила её ловил Next и отдавал 404.
      { source: "/r/:path*", destination: `${API_URL}/r/:path*` },
    ];
  },
};

export default nextConfig;
