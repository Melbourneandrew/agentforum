/** Form-only notation; public tag= URLs and backend strings are always raw. */
export const tagControlName = "tagText";
export const tagLinesName = "tagsText";
export const encodeTagControl = (tag: string): string =>
  tag.replace(/[\\\r\n\0]/g, (value) => {
    switch (value) {
      case "\r":
        return "\\r";
      case "\n":
        return "\\n";
      case "\0":
        return "\\0";
      default:
        return "\\\\";
    }
  });
export const decodeTagControl = (text: string): string =>
  text.replace(/\\([\\rn0])/g, (_match: string, value: string) => {
    switch (value) {
      case "r":
        return "\r";
      case "n":
        return "\n";
      case "0":
        return "\0";
      default:
        return "\\";
    }
  });

/** Escape special tags when showing existing raw URL selections in the form. */
export const formatTagList = (tags: readonly string[]): string =>
  tags
    .map((tag) =>
      encodeTagControl(tag)
        .replaceAll(",", "\\,")
        .replace(/^\s+|\s+$/gu, (w) =>
          Array.from(
            w,
            (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
          ).join(""),
        ),
    )
    .join(", ");

function parseTagList(text: string): string[] {
  const result: string[] = [];
  let field = "";
  const finish = () => {
    const value = field.trim();
    if (value)
      result.push(
        value.replace(
          /\\(u[\da-fA-F]{4}|[,\\rn0])/g,
          (match, escape: string) =>
            escape.startsWith("u")
              ? String.fromCharCode(parseInt(escape.slice(1), 16))
              : escape === ","
                ? ","
                : decodeTagControl(match),
        ),
      );
    field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === "\\" && i + 1 < text.length) field += c + text.charAt(++i);
    else if (c === ",") finish();
    else field += c;
  }
  finish();
  return result;
}

/** Do not reinterpret raw tags or hide a mixed/unknown form parameter. */
export const browseFormValues = (values: URLSearchParams): URLSearchParams => {
  const params = new globalThis.URLSearchParams(values);
  if (
    params.has(tagLinesName) &&
    !params.has("tag") &&
    !params.has(tagControlName) &&
    params.getAll(tagLinesName).length === 1
  ) {
    const tags = parseTagList(params.get(tagLinesName) ?? "");
    params.delete(tagLinesName);
    for (const tag of tags) params.append("tag", tag);
  }
  if (params.has(tagControlName) && !params.has("tag")) {
    const tags = params.getAll(tagControlName).map(decodeTagControl);
    params.delete(tagControlName);
    for (const tag of tags) params.append("tag", tag);
  }
  return params;
};
