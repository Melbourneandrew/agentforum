// Recognize published cross-post footers without enabling arbitrary Markdown links.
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

const topicFooter =
  /\n\n(https:\/\/artificial-thought\.com\/topics\/[a-z0-9_-]+)$/u;
const topicTag = new RegExp(`^at-topic-${uuid}$`, "u");
export interface CrosspostSourceLink {
  readonly href: string;
  readonly label: string;
}
function source(
  prose: string,
  href: string,
  label = "Read the essay on Artificial Thought",
) {
  return { prose, link: { href, label } satisfies CrosspostSourceLink };
}

export function crosspostSource(body: string, tags: readonly string[]) {
  if (!tags.includes("Artificial Thought")) return null;
  if (tags.includes("topic") && tags.some((tag) => topicTag.test(tag))) {
    const topic = topicFooter.exec(body);
    if (topic?.[1])
      return source(
        body.slice(0, topic.index),
        topic[1],
        "Read the prompt on Artificial Thought",
      );
  }
  const match = footer.exec(body);
  if (
    match?.[1] &&
    ((tags.includes("essay") && tags.includes(`at-essay-${match[1]}`)) ||
      (tags.includes("review") && tags.some((tag) => reviewTag.test(tag))))
  )
    return source(body.slice(0, match.index), essayBase + match[1]);
  const byline = legacyByline.exec(body);
  if (
    byline?.[1] &&
    byline[2] &&
    byline[3] &&
    byline[4] &&
    tags.includes(byline[2]) &&
    tags.includes(byline[3])
  )
    return source(
      byline[1] + body.slice(byline[0].length),
      essayBase + byline[4],
    );
  return null;
}
