import { CommentsPage } from "./components/CommentsPage";
import { CommentCard } from "./components/CommentCard";
import { Footer } from "@/components/Footer";
import { Metadata } from "next";
import { siteConfig } from "../metadata";
import { Suspense } from "react";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import User from "@/models/User";
import { getCanonicalPostId } from "@/lib/post-id";
import { RESTRICTED_RATINGS } from "@/lib/content-access";
import { toPublicPremiumBadge } from "@/lib/public-post";

// Static metadata keeps this page ISR/static-cached. Filtered URLs
// (`/comments?author=…`) get `X-Robots-Tag: noindex, follow` in proxy.ts.
export const metadata: Metadata = {
  title: "Recent Comments & Discussions",
  description:
    "Read recent comments and discussions from the f0ck.org anonymous imageboard. Safe comments are public; sign in to join threads and reply to uploaded images, GIFs and videos.",
  keywords: [
    "imageboard comments",
    "anonymous comments",
    "recent discussions",
    "f0ck.org comments",
    "community",
  ],
  alternates: {
    canonical: `${siteConfig.url}/comments`,
    types: {
      "application/rss+xml": `${siteConfig.url}/comments/rss.xml`,
    },
  },
  robots: { index: true, follow: true },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

// ISR, damit die serverseitig gerenderte erste Seite nicht seit dem Deploy
// einfriert (der Client-Fetch danach bleibt unverändert).
export const revalidate = 3600;

/** Default der Client-Liste (`CommentList.tsx`: `limit=10`). */
const COMMENTS_PAGE_SIZE = 10;

/**
 * Erste Seite der /comments-Liste serverseitig.
 *
 * Anonyme Sicht — exakt die Regeln von `GET /api/comments` inkl.
 * Content-Policy aus `src/lib/content-access.ts`:
 *   - nur `status: "approved"`
 *   - Autoren mit privatem Profil / deaktivierten Kommentaren ausgeblendet
 *   - Eltern-Post muss `safe` sein (kein sketchy/unsafe für Crawler)
 *   - neueste zuerst
 *
 * Fehler werden geschluckt: ohne Mongo (z. B. `next build`) fällt die Seite
 * auf das bisherige Verhalten zurück, statt den Build zu killen.
 */
async function getInitialComments(): Promise<any[]> {
  try {
    await dbConnect();

    // Gleicher globaler Privacy-Filter wie in der API für anonyme Betrachter.
    const hiddenAuthors = await User.find({
      $or: [
        { "privacySettings.isProfilePrivate": true },
        { "privacySettings.showComments": false },
      ],
    })
      .select("_id")
      .lean();

    const match: Record<string, unknown> = { status: "approved" };
    if (hiddenAuthors.length > 0) {
      match.author = { $nin: hiddenAuthors.map((user) => user._id) };
    }

    const restricted = [...RESTRICTED_RATINGS];

    // IDs der ersten Seite bestimmen und dabei den Eltern-Post prüfen.
    // `$not: { $in: restricted }` matcht auch Kommentare ohne (gelöschten) Post
    // — die rendert die Liste heute ebenfalls.
    const firstPage = await Comment.aggregate([
      { $match: match },
      {
        $lookup: {
          from: "posts",
          localField: "post",
          foreignField: "_id",
          as: "parentPost",
        },
      },
      { $unwind: { path: "$parentPost", preserveNullAndEmptyArrays: true } },
      { $match: { "parentPost.contentRating": { $not: { $in: restricted } } } },
      { $sort: { createdAt: -1 } },
      { $limit: COMMENTS_PAGE_SIZE },
      { $project: { _id: 1 } },
    ]);

    if (firstPage.length === 0) return [];

    // Gleiche Pops/Reihenfolge wie die API, damit die Karten identisch sind.
    const comments = await Comment.find({
      _id: { $in: firstPage.map((comment) => comment._id) },
    })
      .sort({ createdAt: -1 })
      .populate("author", "username avatar role premium")
      .populate({
        path: "post",
        select:
          "_id id numericId title imageUrl videoUrl thumbnailUrl meta nsfw type contentRating",
      })
      .populate({
        path: "replyTo",
        populate: {
          path: "author",
          select: "username avatar",
        },
      });

    const processed = comments.map((comment) => {
      const processedComment = comment.toObject() as Record<string, any>;

      if (processedComment.post && processedComment.post._id) {
        const parent = processedComment.post;
        const canonical = getCanonicalPostId(parent);
        if (canonical != null) {
          if (parent.id == null) parent.id = Number(canonical);
          if (parent.numericId == null) parent.numericId = Number(canonical);
        }
        // Medien-URLs bleiben stehen: die erste Seite enthält nur `safe`
        // Eltern-Posts (siehe Filter oben).
      }

      if (processedComment.replyTo) {
        processedComment.replyTo.id = String(processedComment.replyTo._id);
        // Ein Verweis auf einen nicht freigegebenen Eltern-Kommentar darf
        // dessen Inhalt nicht durchreichen (wie in der API).
        if (processedComment.replyTo.status !== "approved") {
          delete processedComment.replyTo.content;
        }
      }

      // Reporter-Identitäten sind Moderationsdaten.
      delete processedComment.reports;

      if (processedComment.author) {
        processedComment.author.premium = toPublicPremiumBadge(
          processedComment.author.role,
          processedComment.author.premium,
        );
      }

      processedComment.id = String(processedComment._id);

      return processedComment;
    });

    // Plain JSON (ObjectId/Date → String) für die Übergabe an Client-Props.
    return JSON.parse(JSON.stringify(processed));
  } catch (error) {
    console.warn("Initial comments for /comments could not be loaded:", error);
    // During `next build` fall back to an empty shell so a DB-less build still
    // succeeds. At runtime a DB hiccup must not cache an empty 200 page
    // (Google would classify it as a soft 404); let Next serve the stale ISR
    // copy or a 5xx instead.
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    return [];
  }
}

/**
 * Fallback der Suspense-Grenze: dieselben Karten aus derselben Komponente,
 * damit Crawler statt "Loading comments..." die echte erste Seite sehen.
 */
function CommentsPageFallback({ comments }: { comments: any[] }) {
  return (
    <div className="min-h-screen flex flex-col">
      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="space-y-6">
          <div className="space-y-3">
            {comments.map((comment, index) => (
              <CommentCard
                key={`comment-${comment.id || "comment"}-${index}`}
                comment={comment}
                index={index}
              />
            ))}
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}

export default async function Comments() {
  const initialComments = await getInitialComments();

  return (
    <>
      <header className="container mx-auto max-w-4xl px-4 pt-6">
        <h1 className="font-[family-name:var(--font-space-grotesk)] text-2xl font-semibold text-gray-900 md:text-3xl dark:text-gray-100">
          Recent Comments &amp; Discussions
        </h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          Read the latest public comments from the f0ck.org community:
          reactions, replies and discussions on uploaded images, GIFs and
          videos.
        </p>
      </header>
      <Suspense fallback={<CommentsPageFallback comments={initialComments} />}>
        <CommentsPage initialComments={initialComments} />
      </Suspense>
    </>
  );
}
