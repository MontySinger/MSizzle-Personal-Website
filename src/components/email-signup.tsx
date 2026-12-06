"use client";

import { useRef, useState, type FormEvent } from "react";

/**
 * Email capture for a future public list. Nothing is sent yet: an address
 * lands in the Email Signups Notion database via /api/subscribe. This is not
 * Monty Monthly, which is private and hand-added.
 *
 * A honeypot field plus a time-on-page value give the API route two cheap bot
 * gates, matching the advice form.
 */
export function EmailSignup() {
  const [email, setEmail] = useState("");
  const [hp, setHp] = useState("");
  const [stage, setStage] = useState<"form" | "done">("form");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountTime = useRef(Date.now());

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending || email.trim().length === 0) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          path: window.location.pathname,
          hp,
          t: Date.now() - mountTime.current,
        }),
      });
      if (res.ok) {
        setStage("done");
      } else if (res.status === 400) {
        setError("That doesn't look like an email address.");
      } else {
        setError("Didn't go through. Try again in a minute.");
      }
    } catch {
      setError("Didn't go through. Try again in a minute.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="email-signup-heading"
      className="mt-16 border-t border-[var(--color-border-strong)] pt-8"
    >
      <h2
        id="email-signup-heading"
        className="font-mono text-sm text-[var(--color-text-muted)]"
      >
        Email list
      </h2>

      {stage === "form" ? (
        <form onSubmit={onSubmit} className="mt-3" noValidate>
          <p className="text-[var(--color-text)]">
            I&apos;m not sending one yet. Leave your email and you&apos;ll get
            the first one when I start.
          </p>
          <div className="mt-5 flex items-end gap-4">
            <label htmlFor="email-signup-input" className="sr-only">
              Email address
            </label>
            <input
              id="email-signup-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="block w-full min-w-0 border-0 border-b border-[var(--color-text)] bg-transparent px-0 pb-2 text-lg text-[var(--color-text)] outline-none"
            />
            <button
              type="submit"
              disabled={pending || email.trim().length === 0}
              aria-busy={pending}
              data-umami-event="email-signup"
              className="shrink-0 pb-2 font-mono text-sm underline-offset-4 hover:underline disabled:opacity-40 disabled:no-underline"
            >
              Add me
            </button>
          </div>
          <p className="mt-4 font-mono text-xs text-[var(--color-text-muted)]">
            Nothing until I start. Then one click to leave.
          </p>
          {error && (
            <p role="alert" className="mt-3 font-mono text-xs text-[var(--color-text)]">
              {error}
            </p>
          )}
          {/* Honeypot */}
          <div
            className="absolute -left-[9999px] h-px w-px overflow-hidden"
            aria-hidden="true"
          >
            <input
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={hp}
              onChange={(e) => setHp(e.target.value)}
            />
          </div>
        </form>
      ) : (
        <p role="status" className="mt-3 text-[var(--color-text)]">
          You&apos;re on the list. Nothing yet. I&apos;ll write when there&apos;s
          something worth sending.
        </p>
      )}
    </section>
  );
}
