import { Client } from "@notionhq/client";
import type {
  BlockObjectResponse,
  PageObjectResponse,
} from "@notionhq/client/build/src/api-endpoints";

/**
 * Publishes essays Monty has approved.
 *
 * Approval is the "Ready to publish" checkbox on a Blogs database entry.
 * Nothing else is ever published: an unticked draft is never touched. For each
 * ticked entry this:
 *   1. checks it has a title and some text,
 *   2. fills a missing Slug (from the title) and Date (today),
 *   3. copies every externally hosted image (cover and body) into Notion, so
 *      the essay never depends on Substack or any other outside server,
 *   4. turns Published on and Ready off,
 *   5. writes what happened to "Publish log" on the entry.
 * A problem leaves the entry unpublished, unticks Ready so it is not retried
 * every day, and says why in "Publish log". Monty fixes it and ticks again.
 */

export const READY_PROP = "Ready to publish";
export const LOG_PROP = "Publish log";

const notion = new Client({ auth: process.env.NOTION_TOKEN });
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // Notion single-part upload limit

export type PublishResult = {
  id: string;
  title: string;
  slug?: string;
  status: "published" | "failed" | "would-publish";
  detail: string;
};

export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

export function uniqueSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

const plain = (rich: { plain_text: string }[] | undefined) =>
  (rich ?? []).map((t) => t.plain_text).join("");

function titleOf(page: PageObjectResponse): string {
  const prop = Object.values(page.properties).find((p) => p.type === "title");
  return prop && prop.type === "title" ? plain(prop.title).trim() : "";
}

function slugOf(page: PageObjectResponse): string {
  const prop = page.properties.Slug;
  return prop && prop.type === "rich_text" ? plain(prop.rich_text).trim() : "";
}

async function allEntries(dbId: string): Promise<PageObjectResponse[]> {
  const pages: PageObjectResponse[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.databases.query({
      database_id: dbId,
      start_cursor: cursor,
    });
    for (const p of res.results) if ("properties" in p) pages.push(p as PageObjectResponse);
    cursor = res.has_more ? res.next_cursor ?? undefined : undefined;
  } while (cursor);
  return pages;
}

async function allBlocks(blockId: string, out: BlockObjectResponse[] = []) {
  let cursor: string | undefined;
  do {
    const res = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });
    for (const b of res.results) {
      if (!("type" in b)) continue;
      out.push(b as BlockObjectResponse);
      if (b.has_children) await allBlocks(b.id, out);
    }
    cursor = res.has_more ? res.next_cursor ?? undefined : undefined;
  } while (cursor);
  return out;
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** Copy an outside image into Notion and return the upload id. */
async function uploadToNotion(url: string, name: string): Promise<string> {
  const res = await fetch(url, {
    headers: { Accept: "image/png,image/jpeg,image/gif,image/webp" },
  });
  if (!res.ok) throw new Error(`could not download image (${res.status}): ${url}`);
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  const ext = EXT[type];
  if (!ext) throw new Error(`unsupported image type "${type}": ${url}`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error(`image over 20 MB: ${url}`);

  const filename = `${name}.${ext}`;
  const upload = await notion.fileUploads.create({ filename, content_type: type });
  await notion.fileUploads.send({
    file_upload_id: upload.id,
    file: { filename, data: new Blob([bytes], { type }) },
  });
  return upload.id;
}

async function writeLog(pageId: string, message: string, extra: Record<string, unknown> = {}) {
  await notion.pages.update({
    page_id: pageId,
    properties: {
      [LOG_PROP]: {
        rich_text: [{ type: "text", text: { content: message.slice(0, 1900) } }],
      },
      ...extra,
    } as Parameters<typeof notion.pages.update>[0]["properties"],
  });
}

async function publishOne(
  page: PageObjectResponse,
  taken: Set<string>,
  dryRun: boolean
): Promise<PublishResult> {
  const title = titleOf(page);
  const base = { id: page.id, title: title || "(untitled)" };

  if (!title) {
    if (!dryRun) await writeLog(page.id, "Not published: add a title, then tick Ready again.", { [READY_PROP]: { checkbox: false } });
    return { ...base, status: "failed", detail: "no title" };
  }

  const blocks = await allBlocks(page.id);
  const hasText = blocks.some((b) => {
    const body = (b as unknown as Record<string, { rich_text?: { plain_text: string }[] }>)[b.type];
    return plain(body?.rich_text).trim().length > 0;
  });
  if (!hasText) {
    if (!dryRun) await writeLog(page.id, "Not published: the page has no text, then tick Ready again.", { [READY_PROP]: { checkbox: false } });
    return { ...base, status: "failed", detail: "no text" };
  }

  const ownSlug = slugOf(page);
  const slug = ownSlug || uniqueSlug(slugify(title), taken);
  if (!slug) {
    if (!dryRun) await writeLog(page.id, "Not published: set a Slug (the title has no letters to make one from), then tick Ready again.", { [READY_PROP]: { checkbox: false } });
    return { ...base, status: "failed", detail: "no slug" };
  }

  const outsideImages = blocks.flatMap((b) =>
    b.type === "image" && b.image.type === "external"
      ? [{ id: b.id, url: b.image.external.url, caption: b.image.caption }]
      : []
  );
  const outsideCover = page.cover?.type === "external" ? page.cover.external.url : null;

  if (dryRun) {
    return {
      ...base,
      slug,
      status: "would-publish",
      detail: `${outsideImages.length} body image(s) and ${outsideCover ? 1 : 0} cover to copy into Notion`,
    };
  }

  try {
    let n = 0;
    for (const block of outsideImages) {
      n += 1;
      const id = await uploadToNotion(block.url, `${slug}-image-${n}`);
      await notion.blocks.update({
        block_id: block.id,
        image: { file_upload: { id }, caption: block.caption },
      } as Parameters<typeof notion.blocks.update>[0]);
    }
    if (outsideCover) {
      const id = await uploadToNotion(outsideCover, `${slug}-cover`);
      await notion.pages.update({
        page_id: page.id,
        cover: { type: "file_upload", file_upload: { id } },
      } as Parameters<typeof notion.pages.update>[0]);
    }
  } catch (err) {
    await writeLog(page.id, `Not published: ${(err as Error).message}. Fix or remove that image, then tick Ready again.`, { [READY_PROP]: { checkbox: false } });
    return { ...base, slug, status: "failed", detail: (err as Error).message };
  }

  const today = new Date().toISOString().slice(0, 10);
  const dateProp = page.properties.Date;
  const needsDate = !(dateProp && dateProp.type === "date" && dateProp.date?.start);
  const copied = outsideImages.length + (outsideCover ? 1 : 0);

  await writeLog(
    page.id,
    `Published ${today} at https://montysinger.com/blog/${slug}` +
      (copied ? ` (${copied} image${copied === 1 ? "" : "s"} copied into Notion)` : ""),
    {
      Published: { checkbox: true },
      [READY_PROP]: { checkbox: false },
      ...(ownSlug ? {} : { Slug: { rich_text: [{ type: "text", text: { content: slug } }] } }),
      ...(needsDate ? { Date: { date: { start: today } } } : {}),
    }
  );
  taken.add(slug);
  return { ...base, slug, status: "published", detail: `${copied} image(s) copied` };
}

export async function publishReadyEssays({ dryRun = false } = {}): Promise<PublishResult[]> {
  const dbId = process.env.NOTION_DATABASE_ID;
  if (!dbId) throw new Error("NOTION_DATABASE_ID not set");

  const entries = await allEntries(dbId);
  const taken = new Set(entries.map(slugOf).filter(Boolean));
  const ready = entries.filter((p) => {
    const prop = p.properties[READY_PROP];
    return prop?.type === "checkbox" && prop.checkbox === true;
  });

  const results: PublishResult[] = [];
  for (const page of ready) {
    try {
      results.push(await publishOne(page, taken, dryRun));
    } catch (err) {
      results.push({ id: page.id, title: titleOf(page) || "(untitled)", status: "failed", detail: (err as Error).message });
    }
  }
  return results;
}
