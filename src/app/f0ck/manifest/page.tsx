import { generateMetadata } from "@/app/metadata";
import { ManifestContent } from "./ManifestContent";

export const metadata = generateMetadata({
  title: "Manifest",
  description:
    "The f0ck.org Manifesto — hacker ethics, anonymity philosophy, and the principles that guide our community.",
  canonicalUrl: "https://f0ck.org/f0ck/manifest",
});

export default function ManifestPage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <ManifestContent />
    </>
  );
}
