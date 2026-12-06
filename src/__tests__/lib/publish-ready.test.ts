import { describe, it, expect, vi } from "vitest";

vi.mock("@notionhq/client", () => ({ Client: class {} }));

import { slugify, uniqueSlug } from "@/lib/publish-ready";
import { GET } from "@/app/api/publish-ready/route";
import { NextRequest } from "next/server";

describe("slugify", () => {
  it("makes a readable slug from a title", () => {
    expect(slugify("I Got 50 Parking Tickets, and All I Got Was One Cup of Joe.")).toBe(
      "i-got-50-parking-tickets-and-all-i-got-was-one-cup-of-joe"
    );
  });

  it("drops apostrophes and accents", () => {
    expect(slugify("Mom’s Café Isn't Open")).toBe("moms-cafe-isnt-open");
  });

  it("returns empty for a title with no letters or digits", () => {
    expect(slugify("—!?")).toBe("");
  });
});

describe("uniqueSlug", () => {
  it("keeps a free slug", () => {
    expect(uniqueSlug("essay", new Set(["other"]))).toBe("essay");
  });

  it("numbers a taken slug", () => {
    expect(uniqueSlug("essay", new Set(["essay", "essay-2"]))).toBe("essay-3");
  });
});

describe("GET /api/publish-ready", () => {
  it("refuses a request without the token", async () => {
    const res = await GET(new NextRequest("http://localhost/api/publish-ready"));
    expect(res.status).toBe(401);
  });
});
