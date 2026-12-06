import { NextResponse } from "next/server";
import { createSignup } from "@/lib/notion-signups";

// Public endpoint by design. Stores only the email, the page it came from and
// the time. No IP, user agent or other headers are read or stored.
export const dynamic = "force-dynamic";

// Deliberately loose: one @, something on each side, a dot in the domain, no
// spaces. Real validation happens when the first email is sent.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  return NextResponse.json({ error: "method not allowed" }, { status: 405 });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (body === null || typeof body !== "object") {
    return NextResponse.json(
      { ok: false, error: "invalid json" },
      { status: 400 }
    );
  }

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length === 0 || email.length > 254 || !EMAIL.test(email)) {
    return NextResponse.json(
      { ok: false, error: "invalid email" },
      { status: 400 }
    );
  }

  // Bot gates before any Notion call: a filled honeypot or a submit faster
  // than a person can type gets a silent success and is dropped.
  if (typeof body.hp === "string" && body.hp.length > 0) {
    return NextResponse.json({ ok: true });
  }
  if (typeof body.t === "number" && body.t < 1500) {
    return NextResponse.json({ ok: true });
  }

  const rawPath = typeof body.path === "string" ? body.path.trim() : "";
  const path =
    rawPath.startsWith("/") && rawPath.length <= 200 ? rawPath : undefined;

  try {
    // "exists" also answers ok, so the form never reveals who is on the list.
    await createSignup({ email, path });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("subscribe: " + (err as Error).message);
    return NextResponse.json(
      { ok: false, error: "could not save" },
      { status: 502 }
    );
  }
}
