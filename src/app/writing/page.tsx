import type { Metadata } from "next";
import { getPublishedPosts, getBlocks, type BlogPost } from "@/lib/notion";
import { calculateReadingTime } from "@/utils/reading-time";
import { RuleStrong } from "@/components/editorial/rule-strong";
import { EssayGrid, type EssayGridPost } from "@/components/editorial/essay-grid";
import { PageHeroBand } from "@/components/v3/page-hero-band";
import { EmailSignup } from "@/components/email-signup";

// ISR -- matches /, /events cadence (RESEARCH § Pitfall 9). 30 minutes balances
// fresh Notion-sourced essays against Vercel build minutes on the free tier.
export const revalidate = 1800;

export const metadata: Metadata = {
  title: "Writing",
  description:
    "Long-form essays on philosophy, technology, and the texture of an attentive life.",
  alternates: { canonical: "/writing" },
  openGraph: {
    title: "Writing",
    description:
      "Long-form essays on philosophy, technology, and the texture of an attentive life.",
    url: "/writing",
    type: "website",
  },
};

/**
 * /writing -- essay archive (D-03, D-04).
 *
 * Layout per D-03/D-04 (17.2-03), restyled to match /building:
 *   1. PageHeroBand (v3) -- full-bleed vermilion band, title "Writing"
 *      (replaces the pale PageHero so Writing reads like Building)
 *   3. Essay grid -- delegated to <EssayGrid> (quick task 260722-wov, item 3):
 *      a flat, capped (<=6) grid of Cards with a click-to-expand control that
 *      reveals the full year-grouped view (unchanged grouping) for larger
 *      archives. Essays KEEP real Notion covers when present; title-card is
 *      the fallback (SC-1). Reading time per D (Phase 19 SC-4) computed from
 *      content blocks via getBlocks + calculateReadingTime with per-post
 *      .catch(() => undefined); ISR revalidate=1800 caps Notion call frequency
 *      to one fan-out per 30 min. Failure degrades gracefully to omitting the
 *      reading-time line, never crashing. Grid uses Phase 19 card-grid
 *      offset-shadow treatment (SC-3): 8px ink shadow, vermilion hover, radius 0.
 *   4. <RuleStrong />
 *
 * Defensive fetches: Notion failures render gracefully with
 * empty content rather than crashing. (T-16-07, T-17.2-05, T-19-04)
 */
export default async function WritingPage() {
  let posts: BlogPost[] = [];
  try {
    posts = await getPublishedPosts();
  } catch {}

  // Per-post reading time from content blocks. Each failure degrades gracefully
  // to undefined (no reading-time line) rather than crashing the page. (T-19-04)
  const readingTimeEntries = await Promise.all(
    posts.map(
      async (post) =>
        [
          post.id,
          await getBlocks(post.id)
            .then(calculateReadingTime)
            .catch(() => undefined),
        ] as const
    )
  );
  const readingTimes = new Map(readingTimeEntries);

  // Flat, capped essay grid (quick task 260722-wov item 3) -- delegates
  // year-grouping/expand behavior to <EssayGrid>. Same falsy/unparseable-date
  // guard the old groupPostsByYear used.
  const gridPosts: EssayGridPost[] = posts
    .filter((post) => {
      if (!post.date) return false;
      return !Number.isNaN(new Date(post.date).getUTCFullYear());
    })
    .map((post) => ({
      id: post.id,
      slug: post.slug,
      title: post.title,
      description: post.description,
      tags: post.tags,
      cover: post.cover,
      year: new Date(post.date).getUTCFullYear(),
      readingTime: readingTimes.get(post.id),
    }));

  return (
    <>
      {/* Full-bleed vermilion hero band -- matches /building's PageHeroBand
          (replaces the pale PageHero so Writing and Building read the same). */}
      <PageHeroBand
        title="Writing"
        crumb="Home / Writing"
        sub="Essays on philosophy, technology, and the texture of an attentive life."
      />

      {/* Essay grid: capped flat grid with a show-all control that reveals
          the full year-grouped view (D-03, D-04, Phase 19 SC-3/SC-4, quick
          task 260722-wov item 3). */}
      <section className="px-6 md:px-40">
        <EssayGrid posts={gridPosts} />
        {/* Shown only once the signup database is configured. */}
        {process.env.NOTION_SIGNUPS_DB_ID && (
          <div className="max-w-[62ch] pb-16">
            <EmailSignup />
          </div>
        )}
      </section>

      <RuleStrong />
    </>
  );
}
