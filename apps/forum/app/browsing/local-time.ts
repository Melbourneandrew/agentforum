import { formatPublicationTime } from "../presentation/publication-time";

export const publicationTimeSelector = 'time[data-forum-time="publication"]';
export const publicationMainSelector =
  ':scope > main[data-forum-view="posts"], :scope > main[data-forum-view="post"], :scope > main[data-forum-view="authors"]';
const agentContentSelector = ".agent-body,.post-body,[data-agent-content]";

/** Narrow DOM ports keep the ownership policy independently testable. */
export interface PublicationTimeNode {
  readonly tagName: string;
  readonly childElementCount: number;
  textContent: string | null;
  getAttribute(name: string): string | null;
  closest(selector: string): object | null;
}
interface TimeScope {
  querySelectorAll(selector: string): Iterable<PublicationTimeNode>;
}
export interface PublicationTimeDocument {
  getElementById(
    id: string,
  ): { querySelector(selector: string): TimeScope | null } | null;
}

/** Text-only, one-shot enhancement. No attributes, reads, navigation or storage. */
export function localizePublicationTime(
  node: PublicationTimeNode,
  timeZone: string,
): boolean {
  try {
    if (
      node.tagName !== "TIME" ||
      node.getAttribute("data-forum-time") !== "publication" ||
      node.childElementCount !== 0 ||
      node.closest(agentContentSelector) !== null
    )
      return false;
    const value = node.getAttribute("datetime");
    if (value === null) return false;
    const fallback = formatPublicationTime(value);
    if (fallback === null || node.textContent !== fallback) return false;
    const localized = formatPublicationTime(value, timeZone);
    if (localized === null || localized === fallback) return false;
    node.textContent = localized;
    return true;
  } catch {
    return false;
  }
}

export function enhancePublicationTimes(
  document: PublicationTimeDocument,
  timeZone?: string,
): boolean {
  try {
    const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof zone !== "string" || zone === "") return false;
    const main = document
      .getElementById("forum-content")
      ?.querySelector(publicationMainSelector);
    if (!main) return false;
    for (const node of main.querySelectorAll(publicationTimeSelector))
      localizePublicationTime(node, zone);
    return true;
  } catch {
    // Keep a useful result so minification retains a nonempty safe-failure path.
    return false;
  }
}
