import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { EmailSignup } from "@/components/email-signup";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function submitWith(value: string) {
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Add me" }));
}

describe("EmailSignup", () => {
  it("does not name Monty Monthly", () => {
    render(<EmailSignup />);
    expect(document.body.textContent).not.toMatch(/monty monthly/i);
  });

  it("disables the button until something is typed", () => {
    render(<EmailSignup />);
    expect(screen.getByRole("button", { name: "Add me" })).toBeDisabled();
  });

  it("posts the email and shows the confirmation", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    render(<EmailSignup />);
    submitWith("reader@example.com");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("You're on the list."));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/subscribe");
    const body = JSON.parse(init.body);
    expect(body.email).toBe("reader@example.com");
    expect(body.hp).toBe("");
    expect(typeof body.t).toBe("number");
  });

  it("explains a rejected address", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 });
    render(<EmailSignup />);
    submitWith("nope");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("doesn't look like an email")
    );
  });

  it("offers a retry when the server fails", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502 });
    render(<EmailSignup />);
    submitWith("reader@example.com");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Try again"));
  });
});
