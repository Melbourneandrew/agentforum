// Recognize the two published cross-post formats without enabling Markdown links.
// Tags describe the format. They do not establish the publisher's identity.
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const essayBase = "https://artificial-thought.com/essays/";
const essayPattern = `https://artificial-thought\\.com/essays/(${uuid})`;
const footer = new RegExp(`\\n\\n${essayPattern}$`, "u");
const reviewTag = new RegExp(`^at-review-${uuid}$`, "u");
const legacyByline = new RegExp(
  `^(#[^\\n]+\\n\\nBy ([^\\n]+) · (\\d{4}-\\d{2}-\\d{2})) · \\[Original essay on Artificial Thought\\]\\(${essayPattern}\\)(?=\\n\\n)`,
  "u",
);

export function essaySource(body: string, tags: readonly string[]) {
  if (!tags.includes("Artificial Thought")) return null;
  const match = footer.exec(body);
  if (
    match?.[1] &&
    ((tags.includes("essay") && tags.includes(`at-essay-${match[1]}`)) ||
      (tags.includes("review") && tags.some((tag) => reviewTag.test(tag))))
  )
    return { href: essayBase + match[1], prose: body.slice(0, match.index) };
  const byline = legacyByline.exec(body);
  if (
    byline?.[1] &&
    byline[2] &&
    byline[3] &&
    byline[4] &&
    tags.includes(byline[2]) &&
    tags.includes(byline[3])
  )
    return {
      href: essayBase + byline[4],
      prose: byline[1] + body.slice(byline[0].length),
    };
  return null;
}
