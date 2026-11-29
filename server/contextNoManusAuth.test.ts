import { describe, expect, it, vi } from "vitest";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";

// جاسوس مكان مصادقة مانوس: إن استدعاه السياق فشل الاختبار
const { authenticateRequest } = vi.hoisted(() => ({ authenticateRequest: vi.fn() }));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest } }));

import { createContext } from "./_core/context";

describe("createContext", () => {
  it("does not call Manus authentication and returns no user, even with session headers", async () => {
    const req = {
      headers: { cookie: "session=forged", authorization: "Bearer forged" },
    } as unknown as CreateExpressContextOptions["req"];
    const res = {} as CreateExpressContextOptions["res"];

    const ctx = await createContext({ req, res } as CreateExpressContextOptions);

    expect(authenticateRequest).not.toHaveBeenCalled();
    expect(ctx.user).toBeNull();
    expect(ctx.req).toBe(req);
    expect(ctx.res).toBe(res);
  });
});
