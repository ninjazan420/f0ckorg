import mongoose from "mongoose";
import Blog from "../models/Blog";
import User from "../models/User";

const MONGODB_URI = process.env.MONGODB_URI || "";

const TITLE = "f0ck.org 7.0.0 - we're out of beta";
const SLUG = "f0ck-org-7-0-0-we-re-out-of-beta";

const content = `# 7.0.0 - we're out of beta

so. that's it. after years of importing, migrating, fixing and rebuilding, f0ck.org is officially out of beta.

when this thing started it was a szurubooru fork with a dream and a mongo database held together with hope. then came the imports, the redesign, the api, the pools, the premium stuff, the moderation tools, the whole 5.x and 6.x era. every release was another piece of the old board rebuilt properly. 7.0.0 is the point where we stop calling it a beta.

nothing gets thrown away. the old posts, tags, pools, users and comments are all here. this is the same board, just finally wearing grown-up shoes.

## what's new in 7.0.0

**shuffle mode.** the posts page has a dice now. hit it and the grid is randomised - and it stays random while you page through. the same button brings the normal order back. the post pager has the same toggle, so lightbox browsing can be random too.

**comment permalinks.** every comment has a real link now. copy it, share it, jump straight back to the exact reply.

**better link previews.** posts generate their own og image, and videos expose proper video metadata, so discord, telegram and friends can show them inline instead of a grey box.

**share target.** f0ck.org is a pwa, and now you can share an image or video from your phone straight into the upload flow.

**duplicate detection.** uploads are hashed, and if the same image is already here you get a warning with a link to the original instead of silently creating repost number 47.

**tag wiki and tag pages.** tags can carry a description now, and tag pages look like actual landing pages: what the tag means, the best posts, related tags, aliases.

**reactions without an account.** you still need an account for comments and dms, but you can react to posts and comments anonymously. no signup, no email, just a click.

**premium, but honest.** the premium tab and your profile show the real active subscription: plan, price, renewal or expiry, payment method. you can cancel right there, and the history lists every stripe and monero payment. no mystery charges.

**search that actually searches.** full-text search over titles, tags and uploaders, with filters for images, gifs and videos, rating, date and sort. if a clip service is configured, search also understands what is *in* the picture, and premium users can hit a button to get automatic tag suggestions for a post.

**moderation upgrades.** image hash blocklists for known spam, a spam score on upload, a report queue with aging/sla numbers, and registration now rejects disposable email domains.

**a 7.0.0 winter skin.** the homepage is wearing balloons and confetti until the end of the year. the advent skin still takes over on advent weekends. click the logo, you'll see.

## the stuff that was broken

- the lightbox now respects the rating filter and blur settings. no more unsafe neighbours sneaking in while you page through.
- related posts respect the same blur/hide rules as the rest of the site.
- several profile settings and routes that silently ignored their own settings now do what they say.

## what's next

an onion mirror is on the list. more auto-tagging. more search. maybe fewer bugs, but let's not make promises we can't keep.

welcome to 7.0.0. thanks for sticking around.

- ninja`;

async function seedBlog() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log("Connected to MongoDB");

    const ninja = await User.findOne({ username: "ninja" });
    if (!ninja) {
      console.error("User 'ninja' not found in database");
      await mongoose.disconnect();
      process.exit(1);
    }

    const existing = await Blog.findOne({ slug: SLUG });
    if (existing) {
      existing.title = TITLE;
      existing.content = content;
      existing.published = true;
      existing.tags = ["announcement", "release", "7.0.0"];
      await existing.save();
      console.log(`Updated blog post: ${existing.slug}`);
    } else {
      const post = await Blog.create({
        title: TITLE,
        slug: SLUG,
        content,
        author: ninja._id,
        tags: ["announcement", "release", "7.0.0"],
        published: true,
      });
      console.log(`Created blog post: ${post.title} (slug: ${post.slug})`);
    }

    await mongoose.disconnect();
  } catch (error) {
    console.error("Seed error:", error);
    await mongoose.disconnect();
    process.exit(1);
  }
}

seedBlog();
