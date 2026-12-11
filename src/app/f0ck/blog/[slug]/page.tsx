import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import { siteConfig, generateMetadata as generateBaseMetadata, generateArticleJsonLd } from "@/app/metadata";
import { JsonLdScript } from "@/components/JsonLdScript";
import { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft } from "lucide-react";
import BlogSubscribe from "../components/BlogSubscribe";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import dbConnect from "@/lib/db/mongodb";
import Blog from "@/models/Blog";
import { notFound } from "next/navigation";

interface BlogAuthor {
  username: string;
  avatar?: string;
}

interface BlogPost {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  author: BlogAuthor;
  tags: string[];
  published: boolean;
  featuredImage?: string;
  createdAt: string;
  updatedAt: string;
}

async function getPost(slug: string): Promise<BlogPost | null> {
  try {
    await dbConnect();
    const post = await Blog.findOne({ slug, published: true })
      .populate("author", "username avatar")
      .lean();
    if (!post) return null;
    return {
      id: (post._id as unknown as string).toString(),
      title: post.title,
      slug: post.slug,
      content: post.content,
      excerpt: post.excerpt,
      author: post.author as unknown as BlogAuthor,
      tags: post.tags,
      published: post.published,
      featuredImage: post.featuredImage || undefined,
      createdAt: (post.createdAt as unknown as Date).toISOString(),
      updatedAt: (
        (post.updatedAt as unknown as Date) ??
        (post.createdAt as unknown as Date)
      ).toISOString(),
    };
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPost(slug);
  if (!post) {
    return {
      title: { absolute: `Post not found | ${siteConfig.name}` },
      robots: { index: false, follow: false },
    };
  }
  const canonicalUrl = `${siteConfig.url}/f0ck/blog/${encodeURIComponent(post.slug)}`;
  return generateBaseMetadata({
    title: post.title,
    description: post.excerpt || post.title,
    canonicalUrl,
    ogImage: post.featuredImage || undefined,
  });
}

export default async function BlogPostPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const post = await getPost(slug);

  if (!post) {
    notFound();
  }

  const canonicalUrl = `${siteConfig.url}/f0ck/blog/${encodeURIComponent(post.slug)}`;
  const jsonLd = generateArticleJsonLd({
    title: post.title,
    description: post.excerpt || post.title,
    url: canonicalUrl,
    image: post.featuredImage || undefined,
    datePublished: post.createdAt,
    dateModified: post.updatedAt || post.createdAt,
    authorName: post.author?.username,
    authorUrl: post.author?.username
      ? `${siteConfig.url}/user/${encodeURIComponent(post.author.username)}`
      : undefined,
    keywords: post.tags,
  });

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <JsonLdScript id="json-ld-article" data={jsonLd} />
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-3xl flex-grow">
        <Link
          href="/f0ck/blog"
          className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Blog
        </Link>

        <article>
          {post.featuredImage && (
            <div className="relative w-full h-48 md:h-64 rounded-xl overflow-hidden mb-6 bg-gray-100 dark:bg-gray-800">
              <Image
                src={post.featuredImage}
                alt={post.title}
                fill
                className="object-contain"
                priority
              />
            </div>
          )}

          <h1 className="text-3xl md:text-4xl font-[family-name:var(--font-space-grotesk)] font-semibold text-gray-900 dark:text-gray-100 mb-3">
            {post.title}
          </h1>

          <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500 dark:text-gray-400 mb-8">
            <span>by {post.author?.username || "unknown"}</span>
            <span>·</span>
            <span>
              {new Date(post.createdAt).toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </span>
          </div>

          <div
            className="prose prose-gray dark:prose-invert max-w-none
                        prose-headings:font-[family-name:var(--font-space-grotesk)]
                        prose-headings:text-gray-900 dark:prose-headings:text-gray-100
                        prose-p:text-gray-700 dark:prose-p:text-gray-300 leading-7
                        prose-a:text-blue-600 dark:prose-a:text-blue-400
                        prose-strong:text-gray-900 dark:prose-strong:text-gray-100
                        prose-code:text-sm prose-code:bg-gray-100 dark:prose-code:bg-gray-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded
                        prose-pre:bg-gray-900 dark:prose-pre:bg-gray-950 prose-pre:text-gray-100
                        prose-li:text-gray-700 dark:prose-li:text-gray-300"
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                img: ({ node, ...props }) => (
                  <img
                    {...props}
                    className="max-w-full h-auto rounded-lg my-4"
                    loading="lazy"
                  />
                ),
                a: ({ node, ...props }) => (
                  <a
                    {...props}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 dark:text-blue-400 hover:underline"
                  />
                ),
              }}
            >
              {post.content?.replace(/^(#{1,6})([^\s#])/gm, '$1 $2') || ""}
            </ReactMarkdown>
          </div>

          {post.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
              {post.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-400"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </article>

        <BlogSubscribe className="mt-8" />
      </div>

      <Footer />
    </div>
  );
}
