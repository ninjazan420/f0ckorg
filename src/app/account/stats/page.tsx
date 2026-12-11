import { StatsView } from "@/components/StatsView";

// Own statistics. Foreign profiles live at /user/[username]/stats and
// render the same StatsView in its public (aggregate-only) scope.
export default function StatsPage() {
  return <StatsView />;
}
