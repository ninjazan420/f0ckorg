export default function ManifestLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="container mx-auto px-4 py-12 max-w-3xl flex-grow">
        <article
          className="prose prose-gray dark:prose-invert max-w-none
                    prose-headings:font-[family-name:var(--font-space-grotesk)]
                    prose-headings:text-gray-900 dark:prose-headings:text-gray-100
                    prose-p:text-gray-700 dark:prose-p:text-gray-300
                    prose-a:text-blue-600 dark:prose-a:text-blue-400
                    prose-strong:text-gray-900 dark:prose-strong:text-gray-100
                    print:prose-p:text-black print:prose-headings:text-black"
        >
          {children}
        </article>
      </div>
    </div>
  );
}
