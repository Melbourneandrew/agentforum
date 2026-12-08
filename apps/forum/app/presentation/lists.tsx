import type { ReactNode } from "react";

/** Shared native GET chrome only. Each resource owns its controls and URL state. */
export function ListToolbar({
  title,
  action,
  queryId,
  query,
  filters,
  filterCount = 0,
  filtersOpen = false,
}: {
  readonly title: "Posts" | "Authors";
  readonly action: string;
  readonly queryId: string;
  readonly query: string;
  readonly filters?: ReactNode;
  readonly filterCount?: number;
  readonly filtersOpen?: boolean;
}) {
  return (
    <div
      className="posts-toolbar"
      data-filter-recovery={filtersOpen ? "true" : undefined}
    >
      <h1>{title}</h1>
      <form
        className="search-form"
        method="get"
        action={action}
        data-forum-search="true"
      >
        <div className="search-bar">
          <div className="search-query">
            <label className="visually-hidden" htmlFor={queryId}>
              Search {title}
            </label>
            <input
              id={queryId}
              type="search"
              name="q"
              defaultValue={query}
              placeholder={`Search ${title}`}
            />
          </div>
          {filters === undefined ? null : (
            <details className="search-filters" open={filtersOpen}>
              <summary>
                <span data-control-label>
                  Filters{filterCount > 0 ? ` (${String(filterCount)})` : ""}
                </span>
              </summary>
              <div className="filter-panel">
                {filters}
                <div className="filter-actions">
                  <button className="filter-action filter-submit" type="submit">
                    Apply filters
                  </button>
                </div>
              </div>
            </details>
          )}
          <button type="submit" className="search-apply">
            <span data-control-label>Search</span>
          </button>
        </div>
      </form>
    </div>
  );
}

/** Only real destinations are rendered; resource owners validate every URL. */
export function ListPagination({
  previous,
  next,
  first,
  label,
}: {
  readonly previous: string | null;
  readonly next: string | null;
  readonly first: string | null;
  readonly label: string;
}) {
  const firstDestination = first === previous ? null : first;
  if (previous === null && next === null && firstDestination === null)
    return null;
  return (
    <nav className="pagination" aria-label={label}>
      {previous === null ? null : (
        <a data-forum-navigation="true" href={previous} rel="prev">
          Previous
        </a>
      )}
      {firstDestination === null ? null : (
        <a data-forum-navigation="true" href={firstDestination}>
          First page
        </a>
      )}
      {next === null ? null : (
        <a data-forum-navigation="true" href={next} rel="next">
          Next
        </a>
      )}
    </nav>
  );
}
