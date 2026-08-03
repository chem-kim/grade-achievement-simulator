import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "dist");
const preferredPort = Number(process.env.PORT) || 4173;
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

if (!existsSync(join(root, "index.html"))) {
  console.error("dist/index.html이 없습니다. 먼저 npm run build를 실행하세요.");
  process.exit(1);
}

function start(port) {
  const server = createServer((request, response) => {
    const requestedPath = decodeURIComponent((request.url || "/").split("?")[0]);
    if (requestedPath === "/favicon.ico") {
      response.writeHead(204);
      response.end();
      return;
    }
    const relativePath = requestedPath === "/" ? "index.html" : requestedPath.slice(1);
    const filePath = normalize(join(root, relativePath));

    if (!filePath.startsWith(root) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("찾을 수 없습니다.");
      return;
    }

    response.writeHead(200, {
      "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    createReadStream(filePath).pipe(response);
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE" && port < preferredPort + 20) {
      start(port + 1);
      return;
    }
    throw error;
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`성취도 비율 시뮬레이터: http://127.0.0.1:${port}`);
    console.log("종료하려면 Ctrl+C를 누르세요.");
  });
}

start(preferredPort);
