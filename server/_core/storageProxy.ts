import express, { type Express } from "express";
import path from "path";
import { ENV } from "./env";

export function registerStorageProxy(app: Express) {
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

  app.get("/manus-storage/*", async (req, res) => {
    // External storage is disabled: storage is local only (see server/storage.ts)
    res.status(404).send("External storage is disabled");
    return;

    const key = (req.params as Record<string, string>)[0];
    if (!key) {
      res.status(400).send("Missing storage key");
      return;
    }

    if (!localDir) {
      res.status(500).send("SIRAJ_LOCAL_STORAGE_DIR is not set: external storage is disabled");
      return;
    }

    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(500).send("Storage proxy not configured");
      return;
    }

    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/",
      );
      forgeUrl.searchParams.set("path", key);

      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` },
      });

      if (!forgeResp.ok) {
        const body = await forgeResp.text().catch(() => "");
        console.error(`[StorageProxy] forge error: ${forgeResp.status} ${body}`);
        res.status(502).send("Storage backend error");
        return;
      }

      const { url } = (await forgeResp.json()) as { url: string };
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }

      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      res.status(502).send("Storage proxy error");
    }
  });
}
