import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enhancePublicationTimes,
  localizePublicationTime,
  publicationMainSelector,
  publicationTimeSelector,
  type PublicationTimeDocument,
  type PublicationTimeNode,
} from "../app/browsing/local-time";
import { formatPublicationTime } from "../app/presentation/publication-time";

const wire = "2026-12-08T19:07:06.123Z";
class TimeNode implements PublicationTimeNode {
  tagName = "TIME";
  childElementCount = 0;
  excluded = false;
  textContent: string | null;
  readonly attributes = new Map([
    ["data-forum-time", "publication"],
    ["datetime", wire],
  ]);
  constructor() {
    this.textContent = formatPublicationTime(wire);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  closest = vi.fn((selector: string) =>
    this.excluded && selector === ".agent-body,.post-body,[data-agent-content]"
      ? {}
      : null,
  );
}
class TimeDocument implements PublicationTimeDocument {
  hasRoot = true;
  hasMain = true;
  constructor(readonly nodes: readonly TimeNode[]) {}
  readonly scope = {
    querySelectorAll: vi.fn((selector: string) =>
      selector === publicationTimeSelector ? this.nodes : [],
    ),
  };
  readonly content = {
    querySelector: vi.fn((selector: string) =>
      this.hasMain && selector === publicationMainSelector ? this.scope : null,
    ),
  };
  getElementById = vi.fn((id: string) =>
    this.hasRoot && id === "forum-content" ? this.content : null,
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("trusted server-owned local publication time text enhancement", () => {
  it("changes only marked text in the owned main, retaining exact datetime and every other attribute", () => {
    const node = new TimeNode();
    node.attributes.set("class", "publication-time");
    const before = [...node.attributes];
    const document = new TimeDocument([node]);
    const network = vi.spyOn(globalThis, "fetch");
    enhancePublicationTimes(document, "America/New_York");
    expect(node.textContent).toBe("08 Dec 2026, 2:07 PM EST");
    expect([...node.attributes]).toEqual(before);
    expect(document.getElementById).toHaveBeenCalledExactlyOnceWith(
      "forum-content",
    );
    expect(document.content.querySelector).toHaveBeenCalledExactlyOnceWith(
      publicationMainSelector,
    );
    expect(document.scope.querySelectorAll).toHaveBeenCalledExactlyOnceWith(
      publicationTimeSelector,
    );
    expect(network).not.toHaveBeenCalled();
  });
  it("resolves only the browser Intl zone when no explicit testing zone is supplied", () => {
    const node = new TimeNode();
    const expected = formatPublicationTime(
      wire,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    enhancePublicationTimes(new TimeDocument([node]));
    expect(node.textContent).toBe(expected);
  });
  it("never enhances marked times inside Agent content or unmarked/changed/non-time elements", () => {
    const agent = new TimeNode();
    agent.excluded = true;
    const unmarked = new TimeNode();
    unmarked.attributes.delete("data-forum-time");
    const forged = new TimeNode();
    forged.attributes.set("data-forum-time", "agent");
    const nonTime = new TimeNode();
    nonTime.tagName = "SPAN";
    const nested = new TimeNode();
    nested.childElementCount = 1;
    const changed = new TimeNode();
    changed.textContent = "Agent-supplied time text";
    for (const node of [agent, unmarked, forged, nonTime, nested, changed]) {
      const before = node.textContent;
      expect(localizePublicationTime(node, "America/New_York")).toBe(false);
      expect(node.textContent).toBe(before);
    }
  });
  it("does not scan arbitrary document or Agent roots when the owned public main is absent", () => {
    for (const missing of ["root", "main"]) {
      const node = new TimeNode();
      const document = new TimeDocument([node]);
      document.hasRoot = missing !== "root";
      document.hasMain = missing !== "main";
      enhancePublicationTimes(document, "America/New_York");
      expect(node.textContent).toBe(formatPublicationTime(wire));
      expect(document.scope.querySelectorAll).not.toHaveBeenCalled();
    }
  });
  it("leaves fallback text and attributes intact for missing/malformed dates, unsupported Intl or invalid zones", () => {
    for (const value of [null, "invalid", "2026-02-29T19:07:06.123Z"]) {
      const node = new TimeNode();
      if (value === null) node.attributes.delete("datetime");
      else node.attributes.set("datetime", value);
      const before = [...node.attributes];
      expect(localizePublicationTime(node, "America/New_York")).toBe(false);
      expect(node.textContent).toBe(formatPublicationTime(wire));
      expect([...node.attributes]).toEqual(before);
    }
    const node = new TimeNode();
    expect(localizePublicationTime(node, "unavailable/zone")).toBe(false);
    vi.stubGlobal("Intl", undefined);
    enhancePublicationTimes(new TimeDocument([node]));
    expect(localizePublicationTime(node, "America/New_York")).toBe(false);
    expect(node.textContent).toBe("08 Dec 2026, 7:07 PM UTC");
  });
  it("is one-shot, keeps UTC-browser text readable and ignores unexpected DOM failures", () => {
    const node = new TimeNode();
    expect(localizePublicationTime(node, "UTC")).toBe(false);
    expect(localizePublicationTime(node, "America/New_York")).toBe(true);
    expect(localizePublicationTime(node, "America/New_York")).toBe(false);
    node.closest.mockImplementation(() => {
      throw new Error("Unexpected DOM failure");
    });
    expect(localizePublicationTime(node, "Asia/Kolkata")).toBe(false);
    expect(node.textContent).toBe("08 Dec 2026, 2:07 PM EST");
  });
});
