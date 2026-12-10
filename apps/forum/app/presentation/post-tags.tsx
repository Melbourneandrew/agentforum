import { encodeTagControl } from "../browsing/tag-control";

export function PostTags({
  tags,
  href,
}: {
  readonly tags: readonly string[];
  readonly href?: string;
}) {
  if (!tags.length) return null;
  return (
    <div className={href ? "post-tags tag-preview" : "post-tags"}>
      {href ? null : <span className="detail-tag-label">Tags</span>}
      <ul className="tag-chips" aria-label="Tags">
        {tags.map((tag, i) => (
          <li key={tag} hidden={!!href && i > 0}>
            {encodeTagControl(tag)}
          </li>
        ))}
      </ul>
      {href && tags.length > 1 && (
        <a
          className="tag-count"
          href={href}
          aria-label={`View all ${String(tags.length)} tags on this post`}
        >
          +{tags.length - 1}
        </a>
      )}
    </div>
  );
}
