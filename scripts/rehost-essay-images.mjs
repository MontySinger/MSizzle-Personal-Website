// Moves essay images off Substack's servers onto this site.
//
// Essays live in the Notion database NOTION_DATABASE_ID. Their covers and
// image blocks were imported as external URLs pointing at substackcdn.com.
// This script copies each of those images into public/essay-images/<slug>/
// and then repoints the Notion cover / image block at the copy served from
// montysinger.com. Block IDs do not change, so /api/notion-image keeps working.
//
// Run from the repo root with the project env loaded:
//   node --env-file=.env.local scripts/rehost-essay-images.mjs            # list only
//   node --env-file=.env.local scripts/rehost-essay-images.mjs download   # save files + manifest
//   node --env-file=.env.local scripts/rehost-essay-images.mjs repoint    # update Notion (after deploy)
//
// `repoint` refuses to touch an entry until its new URL answers 200 with an
// image content type, so deploy the downloaded files first. Every change is
// recorded in scripts/essay-images-manifest.json (old URL -> new URL) so it
// can be reversed.

import { Client } from "@notionhq/client";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const mode = process.argv[2] ?? "list";
const SITE = "https://montysinger.com";
const OUT_DIR = "public/essay-images";
const MANIFEST = "scripts/essay-images-manifest.json";

const notion = new Client({ auth: process.env.NOTION_TOKEN });
const DATABASE_ID = process.env.NOTION_DATABASE_ID;
if (!process.env.NOTION_TOKEN || !DATABASE_ID) {
  console.error("NOTION_TOKEN and NOTION_DATABASE_ID must be set");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await fn();
      await sleep(350); // stay under Notion's 3 requests per second
      return out;
    } catch (err) {
      if (err?.code === "rate_limited" && attempt < 4) {
        await sleep(2 ** attempt * 1000);
        continue;
      }
      throw err;
    }
  }
}

const isSubstack = (url) =>
  /(^|\.)substackcdn\.com$|(^|\.)substack-post-media\.s3\.amazonaws\.com$|(^|\.)substack\.com$/.test(
    new URL(url).hostname,
  );

const text = (rich) => (rich ?? []).map((t) => t.plain_text).join("");

async function allPages() {
  const pages = [];
  let cursor;
  do {
    const res = await call(() =>
      notion.databases.query({ database_id: DATABASE_ID, start_cursor: cursor }),
    );
    pages.push(...res.results.filter((p) => "properties" in p));
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return pages;
}

async function imageBlocks(blockId, found = []) {
  let cursor;
  do {
    const res = await call(() =>
      notion.blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 }),
    );
    for (const b of res.results) {
      if (b.type === "image") found.push(b);
      if (b.has_children) await imageBlocks(b.id, found);
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return found;
}

function pageInfo(page) {
  const props = page.properties;
  const titleProp = Object.values(props).find((p) => p.type === "title");
  const slug = text(props.Slug?.rich_text) || page.id.replace(/-/g, "");
  return {
    id: page.id,
    title: text(titleProp?.title),
    slug,
    published: props.Published?.checkbox === true,
  };
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };

async function download(url, slug, label) {
  // Ask for formats every browser and sharp can read; Substack's f_auto would
  // otherwise hand back whatever the Accept header allows.
  const res = await fetch(url, { headers: { Accept: "image/png,image/jpeg,image/gif,image/webp" } });
  if (!res.ok) throw new Error(`download failed ${res.status} for ${url}`);
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  const ext = EXT[type];
  if (!ext) throw new Error(`unexpected content type "${type}" for ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 500) throw new Error(`suspiciously small file (${bytes.length} bytes) for ${url}`);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  const file = `${label}-${hash}.${ext}`;
  const dir = path.join(OUT_DIR, slug);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, file), bytes);
  return { newUrl: `${SITE}/essay-images/${slug}/${file}`, bytes: bytes.length, type };
}

async function loadManifest() {
  try {
    return JSON.parse(await readFile(MANIFEST, "utf8"));
  } catch {
    return [];
  }
}

async function inventory() {
  const entries = [];
  const pages = await allPages();
  for (const page of pages) {
    const info = pageInfo(page);
    if (page.cover?.type === "external" && isSubstack(page.cover.external.url)) {
      entries.push({ ...info, kind: "cover", targetId: page.id, label: "cover", oldUrl: page.cover.external.url });
    }
    const blocks = await imageBlocks(page.id);
    let n = 0;
    for (const b of blocks) {
      n += 1;
      if (b.image.type === "external" && isSubstack(b.image.external.url)) {
        entries.push({
          ...info,
          kind: "block",
          targetId: b.id,
          label: `image-${String(n).padStart(2, "0")}`,
          oldUrl: b.image.external.url,
        });
      }
    }
    console.error(`scanned: ${info.published ? "published" : "draft    "} ${info.slug} (${blocks.length} image blocks)`);
  }
  return { entries, pageCount: pages.length };
}

if (mode === "list" || mode === "download") {
  const { entries, pageCount } = await inventory();
  const bySlug = new Map();
  for (const e of entries) bySlug.set(e.slug, (bySlug.get(e.slug) ?? 0) + 1);
  console.log(`\n${pageCount} pages scanned, ${entries.length} Substack-hosted images in ${bySlug.size} essays`);
  for (const [slug, count] of bySlug) console.log(`  ${String(count).padStart(3)}  ${slug}`);

  if (mode === "download") {
    const manifest = await loadManifest();
    const known = new Set(manifest.map((m) => `${m.targetId}|${m.oldUrl}`));
    let total = 0;
    for (const e of entries) {
      if (known.has(`${e.targetId}|${e.oldUrl}`)) continue;
      const got = await download(e.oldUrl, e.slug, e.label);
      total += got.bytes;
      manifest.push({ ...e, ...got, repointed: false });
      console.log(`saved ${e.slug}/${e.label} (${Math.round(got.bytes / 1024)} KB, ${got.type})`);
    }
    await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`\nmanifest: ${manifest.length} entries, ${Math.round(total / 1024)} KB newly downloaded`);
  }
} else if (mode === "repoint") {
  const manifest = await loadManifest();
  let done = 0;
  let skipped = 0;
  for (const m of manifest) {
    if (m.repointed) continue;
    const head = await fetch(m.newUrl, { method: "HEAD" });
    const type = head.headers.get("content-type") ?? "";
    if (!head.ok || !type.startsWith("image/")) {
      console.log(`NOT LIVE YET, skipped: ${m.newUrl} (${head.status} ${type})`);
      skipped += 1;
      continue;
    }
    if (m.kind === "cover") {
      const page = await call(() => notion.pages.retrieve({ page_id: m.targetId }));
      if (page.cover?.type !== "external" || page.cover.external.url !== m.oldUrl) {
        console.log(`CHANGED SINCE DOWNLOAD, skipped cover: ${m.slug}`);
        skipped += 1;
        continue;
      }
      await call(() =>
        notion.pages.update({ page_id: m.targetId, cover: { type: "external", external: { url: m.newUrl } } }),
      );
    } else {
      const block = await call(() => notion.blocks.retrieve({ block_id: m.targetId }));
      if (block.type !== "image" || block.image.type !== "external" || block.image.external.url !== m.oldUrl) {
        console.log(`CHANGED SINCE DOWNLOAD, skipped block: ${m.slug}/${m.label}`);
        skipped += 1;
        continue;
      }
      await call(() =>
        notion.blocks.update({ block_id: m.targetId, image: { external: { url: m.newUrl } } }),
      );
    }
    m.repointed = true;
    done += 1;
    await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`repointed ${m.slug}/${m.label}`);
  }
  console.log(`\nrepointed ${done}, skipped ${skipped}, total in manifest ${manifest.length}`);
} else {
  console.error(`unknown mode "${mode}" (use: list | download | repoint)`);
  process.exit(1);
}
