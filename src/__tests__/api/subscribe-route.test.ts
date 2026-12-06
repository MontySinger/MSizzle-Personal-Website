import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/notion-signups", () => ({
  createSignup: vi.fn(async () => "created" as const),
}));

import { createSignup } from "@/lib/notion-signups";
import { POST, GET } from "@/app/api/subscribe/route";

const mockCreate = vi.mocked(createSignup);

beforeEach(() => {
  mockCreate.mockReset().mockResolvedValue("created");
});

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}

describe("POST /api/subscribe", () => {
  it("stores a trimmed, lowercased email with its page", async () => {
    const res = await post({ email: "  Reader@Example.COM ", path: "/writing", t: 5000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mockCreate).toHaveBeenCalledWith({ email: "reader@example.com", path: "/writing" });
  });

  it("answers ok for an address already on the list", async () => {
    mockCreate.mockResolvedValue("exists");
    const res = await post({ email: "reader@example.com", t: 5000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it.each(["", "   ", "no-at-sign", "a@b", "two words@example.com", "a".repeat(250) + "@x.com"])(
    "rejects %j with 400",
    async (email) => {
      const res = await post({ email, t: 5000 });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid email");
      expect(mockCreate).not.toHaveBeenCalled();
    }
  );

  it("rejects bad json with 400", async () => {
    const res = await post("{not json");
    expect(res.status).toBe(400);
  });

  it("silently drops a filled honeypot", async () => {
    const res = await post({ email: "bot@example.com", hp: "x", t: 5000 });
    expect(res.status).toBe(200);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("silently drops an instant submit", async () => {
    const res = await post({ email: "bot@example.com", t: 200 });
    expect(res.status).toBe(200);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("ignores a path that is not a site path", async () => {
    await post({ email: "reader@example.com", path: "https://evil.example", t: 5000 });
    expect(mockCreate).toHaveBeenCalledWith({ email: "reader@example.com", path: undefined });
  });

  it("returns 502 when Notion fails", async () => {
    mockCreate.mockRejectedValue(new Error("boom"));
    const res = await post({ email: "reader@example.com", t: 5000 });
    expect(res.status).toBe(502);
  });
});

describe("GET /api/subscribe", () => {
  it("returns 405", async () => {
    const res = await GET();
    expect(res.status).toBe(405);
  });
});
