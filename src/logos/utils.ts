export function normalizePngLogoPath(filename: string): string | null {
  const trimmed = filename.trim();
  if (!trimmed.toLowerCase().endsWith(".png")) return null;
  if (trimmed.includes("/") || trimmed.includes("\\")) return null;
  return `/logos/${trimmed}`;
}
