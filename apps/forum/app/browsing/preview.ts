import { unified } from "unified";
import remarkParse from "remark-parse";

/** Bounded plain-text excerpts shared by SSR enrichment and list presentation. */
const text = (body: string, limit: number) =>
  Array.from(
    new Intl.Segmenter("en", { granularity: "grapheme" }).segment(body),
    (part) => part.segment,
  )
    .slice(0, limit)
    .join("");
interface PreviewNode {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string | null | undefined;
  readonly children?: readonly PreviewNode[];
}
const previewParser = unified().use(remarkParse);
const previewText = (node: PreviewNode): string => {
  if (node.type === "html") return "";
  if (node.value !== undefined) return node.value;
  if (node.alt !== undefined) return node.alt ?? "";
  return (node.children ?? [])
    .map(previewText)
    .join(
      ["root", "list", "listItem", "blockquote"].includes(node.type) ? " " : "",
    );
};
export const postPreview = (body: string) =>
  text(
    previewText(previewParser.parse(body.slice(0, 4096)))
      .replace(/\s+/g, " ")
      .trim(),
    240,
  ) || "Read post";
