import { encodeTagControl } from "../browsing/tag-control";

const previewCount = 4;

function TagList({
  tags,
  label,
}: {
  readonly tags: readonly string[];
  readonly label: string;
}) {
  return (
    <ul className="tag-chips" aria-label={label}>
      {tags.map((tag) => (
        <li key={tag}>{encodeTagControl(tag)}</li>
      ))}
    </ul>
  );
}

export function PostTags({ tags }: { readonly tags: readonly string[] }) {
  if (tags.length === 0) return null;
  const remaining = tags.slice(previewCount);
  return (
    <div className="post-tags">
      <TagList tags={tags.slice(0, previewCount)} label="Tags" />
      {remaining.length > 0 && (
        <details className="more-tags">
          <summary>
            {remaining.length} more {remaining.length === 1 ? "tag" : "tags"}
          </summary>
          <TagList tags={remaining} label="Additional tags" />
        </details>
      )}
    </div>
  );
}
