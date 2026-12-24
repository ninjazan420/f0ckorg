import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Notification from "@/models/Notification";

// GET /api/notifications - Alle Benachrichtigungen für den aktuellen Benutzer abrufen
export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(req.url);
    const requestedLimit = Number(url.searchParams.get("limit") || "10");
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 50)
      : 10;
    const pageRaw = Number(url.searchParams.get("page") || "1");
    const page = Number.isFinite(pageRaw) ? Math.max(pageRaw, 1) : 1;
    const skip = (page - 1) * limit;
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";

    // Custom type filter: ?type=comment&type=like or ?types=comment,like.
    // Unknown values are ignored; an empty valid set returns everything.
    const VALID_TYPES = [
      "comment",
      "reply",
      "like",
      "favorite",
      "mention",
      "follow",
      "dm",
      "tagUpdate",
      "premiumGift",
      "system",
    ];
    const requestedTypes = [
      ...url.searchParams.getAll("type"),
      ...(url.searchParams.get("types")?.split(",") ?? []),
    ]
      .map((t) => t.trim())
      .filter((t) => VALID_TYPES.includes(t));

    await dbConnect();

    // Query-Objekt erstellen
    const query: any = { recipient: session.user.id };

    // Nur ungelesene Benachrichtigungen, wenn unreadOnly=true
    if (unreadOnly) {
      query.read = false;
    }

    if (requestedTypes.length > 0) {
      query.type = { $in: [...new Set(requestedTypes)] };
    }

    console.log(`Fetching notifications for user ${session.user.id}:`, query);

    // Benachrichtigungen abrufen
    const notifications = await Notification.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate({
        path: "relatedId",
        select: "title content numericId id author thumbnailUrl imageUrl",
      });

    // Aktualisiere alle geladenen Benachrichtigungen mit korrekten Post-IDs
    for (const notification of notifications) {
      // Überprüfe alle Post-bezogenen Benachrichtigungen
      if (notification.relatedModel === "Post" && notification.relatedId) {
        let needsUpdate = false;
        const updateData = { ...(notification.data || {}) };

        // 1. Stelle sicher, dass wir eine korrekte postId haben (kanonisch: `id`, Fallback `numericId`)
        // WICHTIG: Hier müssen wir alle möglichen ID-Varianten berücksichtigen
        const canonicalId =
          notification.relatedId.id ?? notification.relatedId.numericId;
        if (
          canonicalId &&
          (!updateData.postId || updateData.postId !== canonicalId.toString())
        ) {
          updateData.postId = canonicalId.toString();
          needsUpdate = true;
          console.log(
            `Fixing postId for notification ${notification._id}: ${updateData.postId}`,
          );
        }

        // 2. Stelle sicher, dass wir ein Thumbnail haben
        if (
          !updateData.postThumbnail &&
          (notification.relatedId.thumbnailUrl ||
            notification.relatedId.imageUrl)
        ) {
          updateData.postThumbnail =
            notification.relatedId.thumbnailUrl ||
            notification.relatedId.imageUrl;
          needsUpdate = true;
        }

        // 3. Stelle sicher, dass wir einen Titel haben
        if (!updateData.postTitle && notification.relatedId.title) {
          updateData.postTitle = notification.relatedId.title;
          needsUpdate = true;
        }

        // Aktualisiere die Benachrichtigung in der Datenbank, falls Änderungen nötig sind
        if (needsUpdate) {
          try {
            await Notification.findByIdAndUpdate(notification._id, {
              data: updateData,
            });
            // Aktualisiere auch die lokale Instanz für die Antwort
            notification.data = updateData;
          } catch (updateError) {
            console.error(
              `Failed to update notification ${notification._id}:`,
              updateError,
            );
          }
        }
      }
    }

    console.log(`Found ${notifications.length} notifications`);

    // Ungelesene Benachrichtigungen zählen
    const [unreadCount, totalCount] = await Promise.all([
      Notification.countDocuments({
        recipient: session.user.id,
        read: false,
      }),
      Notification.countDocuments(query),
    ]);
    const hasMore = skip + notifications.length < totalCount;

    return NextResponse.json({
      notifications,
      unreadCount,
      hasMore,
      pagination: {
        page,
        limit,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching notifications:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// PATCH /api/notifications - Benachrichtigungen als gelesen markieren
export async function PATCH(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { notificationId, markAllRead } = body;

    await dbConnect();

    if (markAllRead) {
      // Alle Benachrichtigungen als gelesen markieren
      await Notification.updateMany(
        { recipient: session.user.id },
        { read: true },
      );

      return NextResponse.json({
        success: true,
        message: "All notifications marked as read",
      });
    } else if (notificationId) {
      // Einzelne Benachrichtigung als gelesen markieren
      const notification = await Notification.findOne({
        _id: notificationId,
        recipient: session.user.id,
      });

      if (!notification) {
        return NextResponse.json(
          { error: "Notification not found" },
          { status: 404 },
        );
      }

      notification.read = true;
      await notification.save();

      return NextResponse.json({
        success: true,
        message: "Notification marked as read",
      });
    } else {
      return NextResponse.json(
        { error: "Missing required parameter" },
        { status: 400 },
      );
    }
  } catch (error) {
    console.error("Error updating notifications:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// DELETE /api/notifications - Alle Benachrichtigungen des Benutzers löschen
export async function DELETE(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    // Alle Benachrichtigungen des Benutzers löschen
    const result = await Notification.deleteMany({
      recipient: session.user.id,
    });

    return NextResponse.json({
      success: true,
      deletedCount: result.deletedCount || 0,
    });
  } catch (error) {
    console.error("Error deleting notifications:", error);
    return NextResponse.json(
      { error: "Failed to delete notifications" },
      { status: 500 },
    );
  }
}
