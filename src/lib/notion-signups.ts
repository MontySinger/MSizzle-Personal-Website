import { Client } from "@notionhq/client";

const notion = new Client({ auth: process.env.NOTION_TOKEN });

export type SignupInput = {
  email: string;
  path?: string;
};

/**
 * Record an email in the Email Signups database, once per address.
 * Returns "created" for a new address and "exists" when it is already there,
 * so a second signup never makes a duplicate row.
 * Throws if NOTION_SIGNUPS_DB_ID is not set or Notion refuses the write.
 */
export async function createSignup(
  input: SignupInput
): Promise<"created" | "exists"> {
  const dbId = process.env.NOTION_SIGNUPS_DB_ID;
  if (!dbId) {
    throw new Error("NOTION_SIGNUPS_DB_ID not set");
  }

  const existing = await notion.databases.query({
    database_id: dbId,
    filter: { property: "Email", title: { equals: input.email } },
    page_size: 1,
  });
  if (existing.results.length > 0) return "exists";

  type PageProperties = Parameters<typeof notion.pages.create>[0]["properties"];
  const properties: PageProperties = {
    Email: {
      title: [{ type: "text" as const, text: { content: input.email } }],
    },
    "Signed up": {
      date: { start: new Date().toISOString() },
    },
    Status: {
      select: { name: "New" },
    },
  };
  if (typeof input.path === "string" && input.path.length > 0) {
    properties.Page = {
      rich_text: [{ type: "text" as const, text: { content: input.path } }],
    };
  }

  await notion.pages.create({
    parent: { database_id: dbId },
    properties,
  });
  return "created";
}
