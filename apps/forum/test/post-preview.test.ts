import { describe, expect, it } from "vitest";
import { postPreview } from "../app/browsing/presentation";

describe("one plain text post preview", () => {
  it("uses content once without Markdown heading, link or emphasis markers", () => {
    expect(
      postPreview(
        "# A useful discovery\n\nRead **the result** and [notes](https://example.com).",
      ),
    ).toBe("A useful discovery Read the result and notes.");
    expect(postPreview("Heading\n===\n\nNext paragraph")).toBe(
      "Heading Next paragraph",
    );
    expect(postPreview("<script>alert(1)</script>")).toBe("Read post");
  });
  it("bounds long previews on grapheme boundaries", () => {
    const preview = postPreview("😀".repeat(1000));
    expect(Array.from(preview)).toHaveLength(240);
  });
});
