"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import type { FormEvent } from "react";

type DirectoryUser = {
  id: string;
  username: string;
  fullName: string;
  status: string;
  roles: Array<{ role: { name: string } }>;
  campuses: Array<{ campus: { name: string } }>;
  hasPhoto?: boolean;
  organizationalUnits: Array<{ organizationalUnit: { name: string } }>;
};

type DirectoryResponse = {
  users: DirectoryUser[];
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
};

const statusLabels: Record<string, string> = {
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  SUSPENDED: "Suspended",
  LOCKED: "Locked",
  ARCHIVED: "Archived",
};

/**
 * Read-only approved-account directory for leadership roles that hold
 * `users:read` but are not account managers. Mutations stay on the dedicated
 * managers workspace; this view never renders edit actions.
 */
export function UserDirectoryReadonly() {
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);

  const load = useCallback(async (pageNum = 1, reset = true) => {
    const seq = ++requestSeq.current;
    if (reset) {
      setLoading(true);
      setLoadingMore(false);
    } else {
      setLoadingMore(true);
    }
    setError("");
    try {
      const params = new URLSearchParams({ page: String(pageNum), pageSize: "20" });
      if (query.trim()) params.set("search", query.trim());
      const response = await fetch(`/api/user-directory?${params.toString()}`, {
        cache: "no-store",
      });
      const body = (await response.json().catch(() => ({}))) as
        | DirectoryResponse
        | { error?: string };
      if (!response.ok) {
        throw new Error(
          "error" in body && body.error
            ? body.error
            : `Request failed (${response.status}).`,
        );
      }
      if (seq !== requestSeq.current) return;
      const data = body as DirectoryResponse;
      const incoming = data.users ?? [];
      setUsers((current) => {
        if (reset) return incoming;
        const seen = new Set(current.map((user) => user.id));
        return [...current, ...incoming.filter((user) => !seen.has(user.id))];
      });
      setTotal(data.pagination?.total ?? incoming.length ?? 0);
      const currentPageNum = data.pagination?.page ?? pageNum;
      const totalPages = Math.max(1, data.pagination?.pageCount ?? 1);
      setPage(currentPageNum);
      setHasMore(currentPageNum < totalPages);
    } catch (cause) {
      if (seq === requestSeq.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load accounts.");
      }
    } finally {
      if (seq === requestSeq.current) {
        if (reset) setLoading(false);
        else setLoadingMore(false);
      }
    }
  }, [query]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    void load(page + 1, false);
  }, [hasMore, load, loading, loadingMore, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setQuery(search);
  }

  return (
    <section className="user-management" aria-labelledby="user-directory-title">
      <div className="dashboard-welcome">
        <div>
          <h1 id="user-directory-title">Approved Accounts</h1>
          <p>
            Read-only directory of approved accounts within your authorized
            scope. No account changes can be made from this view.
          </p>
        </div>
      </div>

      {error ? (
        <p className="user-alert is-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="user-list-card">
        <header className="user-section-header">
          <h2>Approved Accounts</h2>
          <span>
            {loading ? "Loading accounts…" : `${total} approved account${total === 1 ? "" : "s"}`}
          </span>
        </header>

        <form className="user-filters" onSubmit={submitSearch} role="search">
          <label className="user-search">
            <span>Search</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name, username, or email"
              aria-label="Search approved accounts"
            />
          </label>
          <button className="user-primary-button" type="submit">
            Search
          </button>
        </form>

        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Username</th>
                <th scope="col">Roles</th>
                <th scope="col">Campuses / units</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td><strong>{user.fullName}</strong></td>
                  <td>@{user.username}</td>
                  <td>{user.roles.map(({ role }) => role.name).join(", ") || "—"}</td>
                  <td>
                    {[
                      ...user.campuses.map(({ campus }) => campus.name),
                      ...user.organizationalUnits.map(
                        ({ organizationalUnit }) => organizationalUnit.name,
                      ),
                    ].join(", ") || "—"}
                  </td>
                  <td>
                    <span className={`user-status user-status-${user.status.toLocaleLowerCase("en-US")}`}>
                      {statusLabels[user.status] ?? user.status}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="user-table-message">
                    No approved accounts match this search.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <InfiniteScrollSentinel
          hasMore={hasMore}
          loading={loadingMore}
          onLoadMore={loadMore}
          loadedCount={users.length}
          totalCount={total}
        />
      </div>
    </section>
  );
}
