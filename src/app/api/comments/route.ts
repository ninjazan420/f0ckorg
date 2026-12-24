import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import User from "@/models/User";
import { rateLimit, rateLimitLegacy } from "@/lib/rateLimit";
import mongoose from "mongoose";
import DOMPurify from "isomorphic-dompurify";
import { NotificationService } from "@/lib/services/notificationService";
import { CommentStatsService } from "@/lib/services/commentStatsService";
import {
  findPostByAnyId,
  getCanonicalPostId,
  isObjectIdString,
} from "@/lib/post-id";
import { resolvePostRouteId } from "@/lib/ad-token";
import {
  canReadRating,
  resolveContentAccess,
  guardRestrictedWriteFor,
  unauthorizedWriteResponse,
} from "@/lib/content-access";
import { getActiveRestriction } from "@/lib/user-restrictions-server";
import { commentEditBlock, restrictionErrorBody } from "@/lib/user-restrictions";
import { awardPoints } from "@/lib/premium-points-server";
import { commentPointKey } from "@/lib/premium-points";
import { toPublicPremiumBadge } from "@/lib/public-post";

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showComments: true,
};

function escapeRegex(input: string) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// GET /api/comments
export async function GET(req: Request) {
  try {
    // Identity first: session or X-API-Key (privacy + role checks).
    // Listing policy:
    //   - status=approved for everyone except moderator/admin (no moderated
    //     or pending content in public threads)
    //   - the embedded parent post keeps its media URLs only for ratings the
    //     caller may read (see readableRatings: session/API key → all,
    //     anonymous → safe + sketchy); "unsafe" is embedded without media URLs
    //     so the comment list cannot bypass the rating gate.
    //   - moderation metadata (reports) and content of non-approved parent
    //     comments are only returned to moderator/admin callers.
    const access = await resolveContentAccess(req);
    const session = access.authenticated
      ? {
          user: {
            id: access.userId as string,
            username: access.sessionUser?.username,
            role: access.role || "user",
          },
        }
      : null;
    const isModeratorOrAdmin =
      !!session?.user?.role && ["admin", "moderator"].includes(session.user.role);
    const ownUserId = session?.user?.id || null;
    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get("page") || "1");
    const limit = Math.max(1, parseInt(searchParams.get("limit") || "10"));
    const postId = searchParams.get("postId");
    // Single comment by id (`/api/comments?commentId=<id>`): resolved through
    // the exact same filters as the list — status, author privacy and the
    // parent post rating gate all still apply, so a permalink can never
    // bypass them.
    const commentIdParam = searchParams.get("commentId");
    // Moderation statuses are moderator/admin-only. Everyone else is pinned
    // to "approved" so pending/rejected comments can never be pulled with
    // `status=all|pending|rejected`.
    const requestedStatus = searchParams.get("status") || "approved";
    const status = isModeratorOrAdmin ? requestedStatus : "approved";
    const username = searchParams.get("username");
    const searchText = searchParams.get("searchText");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const minLikes = parseInt(searchParams.get("minLikes") || "0");

    await dbConnect();

    const query: any = {};

    // Basis-Query für postId
    if (postId) {
      // AD links are plain `/post/<token>` now (no marker, so ad blockers
      // cannot match them); legacy `/post/ad-<token>` links stay supported.
      // resolvePostRouteId() maps both to the canonical post id/numeric id,
      // so comment lists on ad pages are not silently empty.
      const resolvedPostId = resolvePostRouteId(postId);
      if (resolvedPostId === null) {
        return NextResponse.json({
          comments: [],
          pagination: { total: 0, pages: 0, current: page, limit },
        });
      }

      const Post = mongoose.model("Post");
      // Kanonisch: id-first, dann numericId bzw. _id (Helper-Reihenfolge)
      const post = await findPostByAnyId(Post, resolvedPostId);
      if (!post) {
        return NextResponse.json({
          comments: [],
          pagination: { total: 0, pages: 0, current: page, limit },
        });
      }
      query.post = post._id;
    }

    // Single-comment lookup (`?commentId=<id>`). Runs through the same
    // status/privacy filters below, so a permalink can never widen access.
    // A malformed id yields the same empty result shape as an unknown post.
    if (commentIdParam !== null) {
      const commentId = commentIdParam.trim();
      if (!isObjectIdString(commentId)) {
        return NextResponse.json({
          comments: [],
          pagination: { total: 0, pages: 0, current: page, limit },
        });
      }
      query._id = commentId;
    }

    // Filter-Bedingungen hinzufügen
    if (username) {
      const users = await User.find({
        username: { $regex: escapeRegex(username), $options: "i" },
      }).select("_id username role privacySettings");

      // Apply privacy filter to username results
      const visibleAuthorIds = users
        .filter((u) => {
          if (isModeratorOrAdmin) return true;
          const privacy = {
            ...DEFAULT_PRIVACY_SETTINGS,
            ...(u.privacySettings || {}),
          };
          const isOwn =
            !!session?.user &&
            session.user.username?.toLowerCase() === u.username?.toLowerCase();
          if (privacy.isProfilePrivate && !isOwn) return false;
          if (!privacy.showComments && !isOwn) return false;
          return true;
        })
        .map((u) => u._id.toString());
      query.author = { $in: visibleAuthorIds };
    } else if (!isModeratorOrAdmin) {
      // No username filter: apply global privacy filter
      const hiddenUsers = await User.find({
        $or: [
          { "privacySettings.isProfilePrivate": true },
          { "privacySettings.showComments": false },
        ],
      }).select("_id");
      const hiddenAuthorIds = hiddenUsers
        .map((u) => u._id.toString())
        .filter((id) => id !== ownUserId);

      if (hiddenAuthorIds.length > 0) {
        query.author = { $nin: hiddenAuthorIds };
      }
    }

    if (searchText) {
      query.content = { $regex: escapeRegex(searchText), $options: "i" };
    }

    if (dateFrom) {
      query.createdAt = { ...query.createdAt, $gte: new Date(dateFrom) };
    }

    if (dateTo) {
      query.createdAt = { ...query.createdAt, $lte: new Date(dateTo) };
    }

    if (minLikes > 0) {
      query["stats.likes"] = { $gte: minLikes };
    }

    if (status !== "all") query.status = status;

    const [comments, total] = await Promise.all([
      Comment.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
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
        }),
      Comment.countDocuments(query),
    ]);

    const processedComments = comments.map((comment) => {
      const processedComment = comment.toObject();

      if (processedComment.post && processedComment.post._id) {
        const p = processedComment.post;
        // Kanonische Antwort-Shape: `id` führend, `numericId` als Spiegel.
        const canonical = getCanonicalPostId(p);
        if (canonical != null) {
          if (p.id == null) p.id = Number(canonical);
          if (p.numericId == null) p.numericId = Number(canonical);
        }

        // Parent posts the caller may not read: the comment thread is returned
        // without the post's media URLs (no side channel around the rating
        // gate). Readable callers keep the full embed — everyone for "safe"
        // and "sketchy", a session or API key for "unsafe".
        if (!canReadRating(access, p.contentRating)) {
          delete p.imageUrl;
          delete p.videoUrl;
          delete p.thumbnailUrl;
          if (p.meta && typeof p.meta === "object") {
            delete p.meta.source;
          }
        }
      }

      if (processedComment.replyTo) {
        processedComment.replyTo.id = processedComment.replyTo._id.toString();
        // A reference to a moderated (non-approved) parent comment must never
        // become a back door to its content for public callers.
        if (
          !isModeratorOrAdmin &&
          processedComment.replyTo.status !== "approved"
        ) {
          delete processedComment.replyTo.content;
        }
      }

      // Reporter identities and reasons are moderation data — kept for
      // moderator/admin listings only, never in a public thread.
      if (!isModeratorOrAdmin) {
        delete processedComment.reports;
      }

      // Never serialize the raw billing subdocument (customerId, invoices,
      // subscription state); keep only the display subset clients render.
      if (processedComment.author) {
        processedComment.author.premium = toPublicPremiumBadge(
          processedComment.author.role,
          processedComment.author.premium,
        );
      }

      processedComment.id = processedComment._id.toString();

      return processedComment;
    });

    return NextResponse.json({
      comments: processedComments,
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        current: page,
        limit,
      },
    });
  } catch (error) {
    console.error("Error fetching comments:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// POST /api/comments
export async function POST(req: Request) {
  try {
    // Write policy (f0ck is an anonymous imageboard):
    //   session or full-scope API key → may comment on any rating
    //   anonymous (no credentials)    → may comment on SAFE posts only
    //   read-scope API key            → 401 (valid credential, wrong scope)
    // The rating check runs right after the target post is resolved, so an
    // anonymous caller gets a clear 401 for sketchy/unsafe posts.
    const access = await resolveContentAccess(req, {
      allowApiKeyScopes: ["full"],
    });
    // A read-scope key is still a credential — never treat it as anonymous,
    // a read-only key must not be able to write.
    if (!access.authenticated && access.apiKeyScope) {
      return unauthorizedWriteResponse();
    }
    const session = access.authenticated
      ? {
          user: {
            id: access.userId as string,
            username: access.sessionUser?.username,
            role: access.role || "user",
          },
        }
      : null;

    // Rate limiting: 10 comments per minute per IP/user
    const ip = getClientIp(req);
    const rateLimitKey = access.userId
      ? `comment_user_${access.userId}`
      : `comment_ip_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 10, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    // Time-boxed comment ban (staff action, see
    // /api/moderation/users/<name>/restrictions). Anonymous comments carry no
    // identity, so only signed-in callers can be banned — and only those are
    // checked here. The body names the end instant so the UI can explain it.
    if (access.userId) {
      const restriction = await getActiveRestriction(access.userId, "comments");
      if (restriction.active) {
        return NextResponse.json(
          restrictionErrorBody("comments", restriction),
          { status: 403 },
        );
      }
    }

    // Get request body
    const body = await req.json();
    const { content, postId, replyTo, isAnonymous } = body;
    console.log("Received comment data:", {
      content,
      postId,
      replyTo,
      isAnonymous,
    });

    if (!content) {
      return NextResponse.json(
        { error: "Missing required field: content" },
        { status: 400 },
      );
    }

    // Überprüfe die Länge des Inhalts
    if (content.length > 500) {
      return NextResponse.json(
        { error: "Content exceeds maximum length of 500 characters" },
        { status: 400 },
      );
    }

    // Entweder postId oder replyTo muss vorhanden sein
    if (!postId && !replyTo) {
      return NextResponse.json(
        { error: "Either postId or replyTo must be provided" },
        { status: 400 },
      );
    }

    await dbConnect();

    let postObjectId;
    let postNumericId;

    // Wenn postId vorhanden ist, verarbeite es wie bisher
    if (postId) {
      // Rotierende AD-URLs (ad-<token>) auflösen, damit auch auf AD-Seiten
      // (inkl. Admin-/Mod-Kommentaren als Werbeinhalt) kommentiert werden kann.
      const resolvedPostId = resolvePostRouteId(postId);
      if (resolvedPostId === null) {
        return NextResponse.json(
          { error: "Invalid or expired ad link" },
          { status: 400 },
        );
      }

      // Post-Existenzprüfung
      const Post = mongoose.model("Post");
      let post;

      if (mongoose.isValidObjectId(resolvedPostId)) {
        post = await Post.findById(resolvedPostId);
      } else {
        // Kanonisch: id-first, dann numericId (Helper-Reihenfolge)
        post = await findPostByAnyId(Post, resolvedPostId);
      }

      if (!post) {
        return NextResponse.json({ error: "Post not found" }, { status: 404 });
      }

      if (post.hasCommentsDisabled) {
        let bypassDisabled = false;
        if (session?.user) {
          const commentUser = await User.findById(session.user.id).select("role");
          if (commentUser && ["admin", "moderator"].includes(commentUser.role)) {
            bypassDisabled = true;
          }
        }
        if (!bypassDisabled) {
          return NextResponse.json(
            { error: "Comments are disabled for this post" },
            { status: 403 },
          );
        }
      }

      // Rating gate for anonymous writers: sketchy/unsafe posts require a
      // session or full-scope API key (the write matrix is unchanged even
      // though both ratings are now publicly readable). Safe posts stay open
      // for anonymous comments — f0ck is an anonymous imageboard.
      if (!access.authenticated) {
        const denied = guardRestrictedWriteFor(
          access,
          (post as { contentRating?: string }).contentRating,
        );
        if (denied) return denied;
      }

      postObjectId = post._id;
      // Kanonisch: Antwort-Shape spiegelt id (numericId nur Legacy-Fallback)
      postNumericId = post.id ?? post.numericId;
    } else if (replyTo) {
      // Reply without postId: resolve the parent comment's post so the rating
      // gate can run for anonymous writers too (fail-closed when the parent
      // cannot be resolved).
      if (!access.authenticated) {
        const ParentPost = mongoose.model("Post");
        const parent = mongoose.Types.ObjectId.isValid(String(replyTo))
          ? await Comment.findById(replyTo).select("post").lean()
          : null;
        const parentPost = parent?.post
          ? ((await ParentPost.findById(parent.post)
              .select("contentRating")
              .lean()) as { contentRating?: string } | null)
          : null;
        const denied = guardRestrictedWriteFor(
          access,
          parentPost?.contentRating,
        );
        if (denied) return denied;
      }
    }

    // Prüfen, ob der Benutzer eingeloggt ist
    // isAnonymous wird nur berücksichtigt, wenn der Benutzer nicht eingeloggt ist
    let author = null;
    let userRole = "user";
    let actualIsAnonymous = true; // Standard: anonym

    // Benutzer abrufen für Rollenprüfung, nur wenn eingeloggt
    if (session?.user) {
      try {
        const user = await User.findById(session.user.id);
        console.log("User found:", user ? user.username : "null");

        if (!user || user.role === "banned") {
          return NextResponse.json(
            { error: "User is not allowed to comment" },
            { status: 403 },
          );
        }

        userRole = user.role;
        author = session.user.id;
        actualIsAnonymous = isAnonymous === true; // Nur wenn explizit auf true gesetzt

        console.log(
          `User is logged in. Using anonymous mode: ${actualIsAnonymous}`,
        );
      } catch (error) {
        console.error("Error finding user:", error);
        return NextResponse.json(
          { error: "Error finding user" },
          { status: 500 },
        );
      }
    } else {
      console.log("No user session. Using anonymous comment.");
      actualIsAnonymous = true;
    }

    console.log(
      "Creating comment with author:",
      author,
      "isAnonymous:",
      actualIsAnonymous,
    );

    const contentWithLineBreaks = content.replace(/\n/g, "<br>");
    // XSS-safe: minimal allowlist (b/i/em/strong/a/p/br/u/s). No
    // RETURN_DOM / IN_PLACE usage; output is rendered via React elements
    // (parseCommentFormatting), never dangerouslySetInnerHTML.
    const sanitizedContent = DOMPurify.sanitize(contentWithLineBreaks, {
      ALLOWED_TAGS: ["b", "i", "em", "strong", "a", "p", "br", "u", "s"],
      ALLOWED_ATTR: ["href", "title", "target"],
    });

    // Create comment
    const commentData = {
      content: sanitizedContent,
      author: isAnonymous === true ? null : session?.user?.id || null,
      post: postObjectId,
      replyTo,
      // All comments are marked as "approved" by default
      status: "approved",
    };

    console.log("Comment data being saved:", JSON.stringify(commentData));

    const comment = new Comment(commentData);

    try {
      await comment.save();
      console.log("Comment saved successfully:", comment._id);

      // Add comment to user's comments array if not anonymous
      if (comment.author) {
        await User.findByIdAndUpdate(comment.author, {
          $addToSet: { comments: comment._id },
        });
      }

      // Aktualisiere die Statistiken
      if (comment.author) {
        await CommentStatsService.updateUserCommentStats(comment.author);
      }
      if (postObjectId) {
        await CommentStatsService.updatePostCommentStats(postObjectId);
      }

      // Premium points (best-effort, after the comment is saved): only an
      // identified author earns. Anonymous comments (no session, API-key
      // only, or posted anonymously — `comment.author` is null for all of
      // them) earn nothing, because no account can be credited safely.
      if (comment.author) {
        await awardPoints(
          comment.author.toString(),
          "comment",
          {
            relatedType: "comment",
            relatedId: comment._id.toString(),
            actorId: comment.author.toString(),
          },
          commentPointKey(comment._id.toString()),
        ).catch((error) =>
          console.warn(
            "Premium points award failed for comment:",
            error instanceof Error ? error.message : "Unknown error",
          ),
        );
      }

      // Send notifications
      try {
        if (replyTo) {
          // For replies to comments
          await NotificationService.notifyCommentReply(comment._id.toString());
        } else {
          // For new comments on posts
          await NotificationService.notifyNewComment(comment._id.toString());
        }

        // New function: Process user mentions and send notifications
        if (session?.user?.id) {
          const authorId = session.user.id;
          const postIdForMention = postObjectId.toString();
          const commentId = comment._id.toString();

          // Import MentionService at the top of the file
          const { MentionService } =
            await import("@/lib/services/mentionService");

          // Extract and process mentions
          await MentionService.extractAndProcessMentions(
            sanitizedContent,
            authorId,
            postIdForMention,
            commentId,
          );
        }
      } catch (notifyError) {
        console.error("Error sending notification:", notifyError);
        // Notification sending error should not affect comment success
      }
    } catch (saveError) {
      console.error("Error saving comment:", saveError);
      return NextResponse.json(
        { error: "Failed to save comment" },
        { status: 500 },
      );
    }

    // Populate der Autor- und Reply-Informationen für die Antwort
    const populatedComment = await Comment.findById(comment._id)
      .populate("author", "username avatar role premium")
      .populate({
        path: "replyTo",
        populate: {
          path: "author",
          select: "username avatar",
        },
      })
      .populate({
        path: "post",
        select: "_id id title numericId thumbnailUrl meta",
      });

    // Stelle sicher, dass wir die korrekte numerische ID des Posts für die Antwort bereitstellen
    const populatedCommentObj = populatedComment.toObject();
    populatedCommentObj.id = populatedCommentObj._id.toString();
    if (populatedCommentObj.author) {
      populatedCommentObj.author.premium = toPublicPremiumBadge(
        populatedCommentObj.author.role,
        populatedCommentObj.author.premium,
      );
    }
    if (populatedCommentObj.post) {
      if (typeof populatedCommentObj.post === "object") {
        // Kanonische Antwort-Shape: `id` führend, `numericId` als Spiegel.
        const canonical = getCanonicalPostId(populatedCommentObj.post);
        const fallback =
          canonical != null
            ? Number(canonical)
            : (postNumericId as number | undefined);
        if (populatedCommentObj.post.id == null && fallback != null) {
          populatedCommentObj.post.id = fallback;
        }
        if (populatedCommentObj.post.numericId == null && fallback != null) {
          populatedCommentObj.post.numericId = fallback;
        }
      }
    }

    return NextResponse.json(populatedCommentObj);
  } catch (error) {
    console.error("Error creating comment:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// PATCH /api/comments/:id
export async function PATCH(req: Request) {
  try {
    // Parse the body first: the comment id may arrive either as the last path
    // segment (`/api/comments/<id>`) or in the body (`{ commentId }`), which
    // is how callers address a comment on the collection URL.
    let body: any;
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const pathSegments = new URL(req.url).pathname.split("/").filter(Boolean);
    const pathCommentId = pathSegments[pathSegments.length - 1];
    const bodyCommentId =
      typeof body?.commentId === "string" ? body.commentId.trim() : "";
    const requestedId =
      bodyCommentId && mongoose.Types.ObjectId.isValid(bodyCommentId)
        ? bodyCommentId
        : pathCommentId;

    if (!requestedId || !mongoose.Types.ObjectId.isValid(requestedId)) {
      return NextResponse.json(
        { error: "Invalid comment ID" },
        { status: 400 },
      );
    }
    const commentId = requestedId;

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { content, action } = body;

    await dbConnect();

    // Find comment
    const comment = await Comment.findById(commentId);
    if (!comment) {
      return NextResponse.json({ error: "Comment not found" }, { status: 404 });
    }

    // Benutzer finden
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Nur für Moderationsaktionen
    if (action && ["approve", "reject"].includes(action)) {
      // Prüfen, ob der Benutzer Moderator oder Admin ist
      if (!["moderator", "admin"].includes(user.role)) {
        return NextResponse.json(
          { error: "Not authorized to moderate comments" },
          { status: 403 },
        );
      }

      comment.status = action === "approve" ? "approved" : "rejected";
      await comment.save();

      revalidatePath("/sitemap_comments.xml");

      return NextResponse.json({ success: true, status: comment.status });
    }

    // Für Bearbeitung von Inhalten
    if (content !== undefined) {
      // Staff (moderator/admin) may edit ANY comment — explicitly including
      // legacy `author: null` comments (anonymous comments, and the
      // anonymous-looking ad comment) so the owner can fix a stale link
      // without writing a new anonymous comment. Everyone else may only edit
      // their own comment; a normal user can never touch someone else's.
      const isStaff = ["moderator", "admin"].includes(user.role);
      const commentAuthorId = comment.author
        ? String((comment.author as any)?._id ?? comment.author)
        : "";
      const isAuthor =
        !!commentAuthorId && commentAuthorId === String(session.user.id);

      console.log("Authorization result in /api/comments:", {
        isAuthor,
        isStaff,
      });

      if (!isStaff && !isAuthor) {
        return NextResponse.json(
          { error: "Not authorized to edit this comment" },
          { status: 403 },
        );
      }

      // Editing is a comment write: an active comment ban blocks it exactly
      // like creating one (403 COMMENT_BANNED with the end instant). The ban
      // binds the proven editor identity — including staff editing someone
      // else's comment — while the approve/reject moderation branch above and
      // deleting an own comment stay untouched.
      const editBlock = commentEditBlock(user.moderation ?? null);
      if (editBlock) {
        return NextResponse.json(editBlock, { status: 403 });
      }

      // Rate limiting für normale Benutzer (nicht für Staff)
      if (!isStaff) {
        const ip = getClientIp(req);
        const rateLimitResult = rateLimitLegacy(`edit_comment_${ip}`, 5, 60);
        if (rateLimitResult) {
          return NextResponse.json(
            { error: "Too many edit attempts. Please try again later." },
            { status: 429 },
          );
        }
      }

      // Überprüfe die Länge des Inhalts
      if (content.length > 500) {
        return NextResponse.json(
          { error: "Content exceeds maximum length of 500 characters" },
          { status: 400 },
        );
      }

      // Ersetze \n durch <br> für korrekte Zeilenumbrüche (same as POST).
      // Minimal allowlist, no IN_PLACE/RETURN_DOM — see POST above.
      const contentWithLineBreaks = content.replace(/\n/g, "<br>");
      const sanitizedContent = DOMPurify.sanitize(contentWithLineBreaks, {
        ALLOWED_TAGS: ["b", "i", "em", "strong", "a", "p", "br", "u", "s"],
        ALLOWED_ATTR: ["href", "title", "target"],
      });

      // Update comment
      comment.content = sanitizedContent;
      await comment.save();

      // Return comment with author
      const populatedComment = await Comment.findById(comment._id)
        .populate("author", "username avatar role premium")
        .populate("replyTo");

      // Formatieren der Antwort für die UI
      const formattedComment = {
        ...populatedComment.toObject(),
        author: !populatedComment.author
          ? {
              id: null,
              username: "Anonymous",
              avatar: null,
            }
          : {
              id: populatedComment.author._id,
              username: populatedComment.author.username || "User",
              avatar: populatedComment.author.avatar,
              role: populatedComment.author.role,
              premium: toPublicPremiumBadge(
                populatedComment.author.role,
                populatedComment.author.premium,
              ),
            },
        id: populatedComment._id,
      };

      return NextResponse.json(formattedComment);
    }

    return NextResponse.json(
      { error: "No valid action or content provided" },
      { status: 400 },
    );
  } catch (error) {
    console.error("Error updating comment:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// DELETE /api/comments/:id
export async function DELETE(req: Request) {
  try {
    const url = new URL(req.url);
    const pathSegments = url.pathname.split("/").filter(Boolean);
    const commentId = pathSegments[pathSegments.length - 1];

    if (!commentId || !mongoose.Types.ObjectId.isValid(commentId)) {
      return NextResponse.json(
        { error: "Invalid comment ID" },
        { status: 400 },
      );
    }

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    // Find comment
    const comment = await Comment.findById(commentId);
    if (!comment) {
      return NextResponse.json({ error: "Comment not found" }, { status: 404 });
    }

    // Check if user is author or moderator/admin
    const user = await User.findById(session.user.id);
    const isAuthor =
      comment.author && comment.author.toString() === session.user.id;
    const isModerator = user && ["moderator", "admin"].includes(user.role);

    if (!isAuthor && !isModerator) {
      return NextResponse.json(
        { error: "Not authorized to delete this comment" },
        { status: 403 },
      );
    }

    // Save post ID and author ID before comment is deleted
    const postId = comment.post;
    const authorId = comment.author;

    // All users can delete comments permanently
    await Comment.findByIdAndDelete(commentId);

    revalidatePath("/sitemap_comments.xml");

    // Update statistics
    await CommentStatsService.updateStatsAfterCommentDeletion(
      commentId,
      postId,
      authorId,
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting comment:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
