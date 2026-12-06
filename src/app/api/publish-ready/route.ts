import { type NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { isAuthorized } from "@/lib/enrich/auth";
import { publishReadyEssays } from "@/lib/publish-ready";
import { pingIndexNow } from "@/lib/seo/indexnow";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Publishes Blogs entries with "Ready to publish" ticked. Run daily by the
 * Vercel cron in vercel.json; also callable by hand with the same token as
 * /api/revalidate to publish right away. Add ?dry=1 to see what would happen.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const dryRun = request.nextUrl.searchParams.get("dry") === "1";

  try {
    const results = await publishReadyEssays({ dryRun });
    const published = results.filter((r) => r.status === "published");
    if (published.length > 0) {
      const paths = ["/", "/writing", "/blog/feed.xml", "/sitemap.xml", ...published.map((r) => `/blog/${r.slug}`)];
      for (const p of paths) revalidatePath(p);
      try {
        await pingIndexNow(paths);
      } catch {}
    }
    return NextResponse.json({ ok: true, dryRun, results });
  } catch (err) {
    console.error("publish-ready: " + (err as Error).message);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
