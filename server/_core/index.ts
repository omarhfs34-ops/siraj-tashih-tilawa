import "dotenv/config";
import express from "express";
import path from "path";
import { createServer } from "http";
import net, { type AddressInfo } from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

function isPortAvailable(port: number, host?: string): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen({ port, host }, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000, host?: string): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port, host)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  // صوت الطلاب من المجلد المحلي وحده. وسيط مانوس ومسار رجوع الدخول غير مسجَّلين
  const localDir = process.env.SIRAJ_LOCAL_STORAGE_DIR;
  if (localDir) {
    app.use(
      "/local-storage",
      express.static(path.resolve(localDir), {
        dotfiles: "ignore", // hidden files and folders answer 404
        index: false, // no index.html for directory paths
        redirect: false, // no trailing-slash redirect for directories
        fallthrough: false, // a miss ends here instead of reaching the SPA catch-all
      }),
    );
  }
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Unset SIRAJ_HOST listens on the local address only; any other interface needs SIRAJ_HOST set explicitly
  const host = process.env.SIRAJ_HOST || "127.0.0.1";
  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort, host);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen({ port, host }, () => {
    const addr = server.address() as AddressInfo;
    const shownHost = addr.family === "IPv6" ? `[${addr.address}]` : addr.address;
    console.log(`Server listening on http://${shownHost}:${addr.port}/ (SIRAJ_HOST=${process.env.SIRAJ_HOST ?? "unset"})`);
  });
}

startServer().catch(console.error);
