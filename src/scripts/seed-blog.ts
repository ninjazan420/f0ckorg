import mongoose from "mongoose";
import Blog from "../models/Blog";
import User from "../models/User";

const MONGODB_URI = process.env.MONGODB_URI || "";

async function seedBlog() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log("Connected to MongoDB");

    const existing = await Blog.findOne({ slug: "welcome-to-f0ck-org-our-new-blog" });
    if (existing) {
      console.log("Blog post already exists, skipping seed");
      await mongoose.disconnect();
      return;
    }

    const ninja = await User.findOne({ username: "ninja" });
    if (!ninja) {
      console.error("User 'ninja' not found in database");
      await mongoose.disconnect();
      process.exit(1);
    }

    const content = `# welcome to f0ck.org — our new blog

so we have a blog now. fancy, right?

this is where we'll post updates about f0ck.org — new features, bug fixes, and whatever else we feel like sharing. no corporate speak, no marketing fluff. just straight talk from the people who actually build this thing.

f0ck.org started as a simple imageboard and it's grown into... well, this. an anonymous platform where you can share images, videos, create pools, and interact with a community that doesn't take itself too seriously.

## what's new in 5.5.1

this release was a big one. here's what changed:

- **hCaptcha protection** — login, registration, and password reset are now protected against bots
- **premium features** — custom nickname colors, avatar frames, and ad-free experience
- **blog system** — you're reading it right now
- **api documentation** — developers can now integrate with our API
- **design overhaul** — everything looks better now, trust us
- **bug fixes** — too many to list, but things work better now

## what's coming next

we've got a roadmap that would make a product manager cry. PWA support, post collections, auto tag suggestions, webhook integrations, and way more.

stay tuned.

— ninja`;

    const post = await Blog.create({
      title: "welcome to f0ck.org — our new blog",
      content,
      author: ninja._id,
      tags: ["announcement", "blog"],
      published: true,
    });

    console.log(`Created blog post: ${post.title} (slug: ${post.slug})`);
    await mongoose.disconnect();
  } catch (error) {
    console.error("Seed error:", error);
    await mongoose.disconnect();
    process.exit(1);
  }
}

seedBlog();
