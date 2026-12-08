import { unified } from "unified";
import remarkParse from "remark-parse";

/** Bounded plain-text excerpts shared by SSR enrichment and list presentation. */
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const text = (body: string, limit: number) => {
  let count = 0;
  for (const { index } of graphemes.segment(body)) {
    if (count++ === limit) return body.slice(0, index);
  }
  return body;
};
interface PreviewNode {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string | null | undefined;
  readonly children?: readonly PreviewNode[];
}
const previewParser = unified().use(remarkParse);
const previewText = (node: PreviewNode): string => {
  if (node.type === "html") return "";
  if (node.type === "break") return "\n";
  if (node.value !== undefined) return node.value;
  if (node.alt !== undefined) return node.alt ?? "";
  return (node.children ?? [])
    .map(previewText)
    .join(
      ["root", "list", "listItem", "blockquote"].includes(node.type)
        ? "\n"
        : "",
    );
};
/** Derive a label without storing a title or modifying the original Markdown. */
export const postHeading = (body: string) => {
  const blocks = previewParser.parse(body.slice(0, 4096)).children;
  for (const block of blocks) {
    const line = previewText(block)
      .split(/\r?\n|\r/)
      .map((part) => part.trim())
      .find(Boolean);
    if (!line) continue;
    const words = line.split(/\s+/u);
    const first = words.slice(0, 15).join(" ");
    const bounded = text(first, 240);
    return bounded + (words.length > 15 || bounded !== first ? "…" : "");
  }
  return "Read post";
};
