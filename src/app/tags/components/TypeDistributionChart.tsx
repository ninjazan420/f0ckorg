import {
  TAG_SIZE_BUCKETS,
  TAG_TRACK_HEX,
  buildConicGradient,
  formatCount,
  formatPercent,
  fractionOf,
  summarizeSizeBuckets,
  type TagSizeBucketEntry,
} from "@/lib/tags-stats";

interface TagSizeChartProps {
  buckets: TagSizeBucketEntry[];
  totalTags: number;
}

/**
 * How big are the tags, really? A donut over post-count buckets (0, 1, 2–5,
 * 6–20, 21+ public posts).
 *
 * The file name is historical: this module used to draw the tag *type*
 * distribution. The general tag category was removed, so every stored tag is
 * typeless and that chart drew a single grey slice. Tag sizes come from the
 * posts themselves, so the slices are always real.
 *
 * Accessibility: the ring is a labelled image, every slice is repeated as
 * visible text (label + tag count + share, never colour alone), and a
 * collapsible table adds the post coverage per bucket.
 */
export function TagSizeChart({ buckets, totalTags }: TagSizeChartProps) {
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const colorFor = (key: string) =>
    TAG_SIZE_BUCKETS.find((bucket) => bucket.key === key)?.color ?? TAG_TRACK_HEX;

  if (total <= 0 || totalTags <= 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 px-6 py-10 text-center dark:border-zinc-700">
        <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
          No tags to break down yet
        </p>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          The size breakdown appears as soon as tags exist.
        </p>
      </div>
    );
  }

  const gradient = buildConicGradient(
    buckets.map((bucket) => ({
      color: colorFor(bucket.key),
      fraction: fractionOf(bucket.count, total),
    })),
  );

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="relative mx-auto h-36 w-36 shrink-0 sm:mx-0">
        <div
          className="absolute inset-0 rounded-full"
          style={{ background: gradient }}
          role="img"
          aria-label={summarizeSizeBuckets(buckets)}
        />
        <div
          className="absolute inset-[24%] rounded-full bg-white/90 dark:bg-zinc-900"
          aria-hidden="true"
        />
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {formatCount(total)}
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            tags
          </span>
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <ul className="space-y-1.5">
          {buckets.map((bucket) => (
            <li key={bucket.key} className="flex items-center gap-2 text-sm">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: colorFor(bucket.key) }}
                aria-hidden="true"
              />
              <span className="font-medium text-zinc-800 dark:text-zinc-100">
                {bucket.label}
              </span>
              <span className="ml-auto tabular-nums text-zinc-600 dark:text-zinc-300">
                {formatCount(bucket.count)}
              </span>
              <span className="w-12 text-right tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatPercent(bucket.count, total)}
              </span>
            </li>
          ))}
        </ul>

        <details className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
          <summary className="cursor-pointer font-medium hover:text-zinc-700 dark:hover:text-zinc-200">
            Show data table
          </summary>
          <table className="mt-2 w-full">
            <caption className="sr-only">
              Tags per post-count bucket, with the post–tag assignments they hold
            </caption>
            <thead>
              <tr className="text-left">
                <th scope="col" className="py-1 pr-2 font-semibold">
                  Public posts
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-semibold">
                  Tags
                </th>
                <th scope="col" className="py-1 pr-2 text-right font-semibold">
                  Share
                </th>
                <th scope="col" className="py-1 text-right font-semibold">
                  Assignments
                </th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((bucket) => (
                <tr
                  key={bucket.key}
                  className="border-t border-zinc-100 dark:border-zinc-800"
                >
                  <td className="py-1 pr-2">{bucket.label}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">
                    {formatCount(bucket.count)}
                  </td>
                  <td className="py-1 pr-2 text-right tabular-nums">
                    {formatPercent(bucket.count, total)}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {formatCount(bucket.posts)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}
