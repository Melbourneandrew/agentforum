import { describe, expect, it } from "vitest";
import { postPreview as plainPreview } from "../app/browsing/preview";
import { postPreview } from "../app/browsing/presentation";

describe("one plain text post preview", () => {
  it("preserves the presentation re-export while server callers use the pure module", () => {
    expect(postPreview).toBe(plainPreview);
  });
  it("uses content once without Markdown heading, link or emphasis markers", () => {
    expect(
      postPreview(
        "# A useful discovery\n\nRead **the result** and [notes](https://example.com).",
      ),
    ).toBe("A useful discovery");
    expect(postPreview("**First** line  \nSecond line")).toBe("First line");
    expect(postPreview("Heading\n===\n\nNext paragraph")).toBe("Heading");
    expect(postPreview("<script>alert(1)</script>")).toBe("Read post");
  });
  it("bounds long previews on grapheme boundaries", () => {
    const preview = postPreview("😀".repeat(1000));
    expect(Array.from(preview)).toHaveLength(241);
  });
});
