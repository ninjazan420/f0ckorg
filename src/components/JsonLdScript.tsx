import { jsonLdToScriptHtml } from "@/app/metadata";

interface JsonLdScriptProps {
  /** Eindeutige ID. Darf pro Dokument nur einmal vorkommen. */
  id: string;
  /** Die zu serialisierenden strukturierten Daten. */
  data: unknown;
}

/**
 * Server-Component, der JSON-LD als LITERALES
 * `<script type="application/ld+json">` in den HTML-Quelltext rendert.
 *
 * Wichtig: `next/script` mit der Default-Strategie (`afterInteractive`)
 * injiziert den Block nur clientseitig — er steht dann NICHT im SSR-HTML,
 * das Crawler und Rich-Results-Tests auswerten. Deshalb wird hier ein
 * schlichtes `<script>` benutzt.
 *
 * XSS: `JSON.stringify` escaped `<`, `>`, `&` und die Unicode-Line-Separators
 * nicht. `jsonLdToScriptHtml()` holt genau das nach, damit ein Titel wie
 * `</script><script>alert(1)</script>` nicht aus dem Block ausbricht.
 */
export function JsonLdScript({ id, data }: JsonLdScriptProps) {
  if (!data) return null;

  return (
    <script
      id={id}
      type="application/ld+json"
      // Escaping passiert in jsonLdToScriptHtml() — verhindert XSS über
      // Nutzerdaten (Titel, Bio, Tags).
      dangerouslySetInnerHTML={{ __html: jsonLdToScriptHtml(data) }}
    />
  );
}

export default JsonLdScript;
