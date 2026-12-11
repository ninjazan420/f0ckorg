import React, { ReactElement } from "react";

function parseInlineFormatting(
  text: string,
  keyPrefix: string,
): ReactElement[] {
  const elements: ReactElement[] = [];
  let remaining = text;
  let keyIdx = 0;

  while (remaining.length > 0) {
    const boldMatch = remaining.match(/\*\*(.+?)\*\*/);
    const italicMatch = remaining.match(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/);
    const underlineMatch = remaining.match(/__(.+?)__/);
    const strikethroughMatch = remaining.match(/~~(.+?)~~/);

    const matches = [
      boldMatch ? { type: "bold", match: boldMatch, priority: 0 } : null,
      italicMatch ? { type: "italic", match: italicMatch, priority: 1 } : null,
      underlineMatch
        ? { type: "underline", match: underlineMatch, priority: 2 }
        : null,
      strikethroughMatch
        ? { type: "strikethrough", match: strikethroughMatch, priority: 3 }
        : null,
    ]
      .filter(Boolean)
      .sort((a, b) => a!.match.index! - b!.match.index!);

    if (matches.length === 0) {
      elements.push(
        <span key={`${keyPrefix}-${keyIdx++}`}>{remaining}</span>,
      );
      break;
    }

    const first = matches[0]!;
    const idx = first.match.index!;

    if (idx > 0) {
      elements.push(
        <span key={`${keyPrefix}-${keyIdx++}`}>
          {remaining.substring(0, idx)}
        </span>,
      );
    }

    const inner = first.match[1];
    const innerElements = parseInlineFormatting(
      inner,
      `${keyPrefix}-${keyIdx}`,
    );

    switch (first.type) {
      case "bold":
        elements.push(
          <strong key={`${keyPrefix}-${keyIdx++}`} className="font-bold">
            {innerElements}
          </strong>,
        );
        break;
      case "italic":
        elements.push(
          <em key={`${keyPrefix}-${keyIdx++}`} className="italic">
            {innerElements}
          </em>,
        );
        break;
      case "underline":
        elements.push(
          <u key={`${keyPrefix}-${keyIdx++}`}>{innerElements}</u>,
        );
        break;
      case "strikethrough":
        elements.push(
          <s key={`${keyPrefix}-${keyIdx++}`} className="line-through">
            {innerElements}
          </s>,
        );
        break;
    }

    remaining = remaining.substring(idx + first.match[0].length);
  }

  return elements;
}

export function parseCommentFormatting(
  text: string,
  keyPrefix = "fmt",
): ReactElement[] {
  if (!text) return [];

  const lines = text.split("\n");
  const elements: ReactElement[] = [];

  lines.forEach((line, lineIdx) => {
    if (lineIdx > 0) {
      elements.push(<br key={`${keyPrefix}-br-${lineIdx}`} />);
    }
    const lineElements = parseInlineFormatting(
      line,
      `${keyPrefix}-l${lineIdx}`,
    );
    elements.push(...lineElements);
  });

  return elements;
}
