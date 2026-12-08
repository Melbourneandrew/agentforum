// Separate harness API client only; observer browser contexts never use this.
import assert from "node:assert/strict";
import { Schema } from "effect";
import type { APIRequestContext } from "playwright";
import { AgentPageResult, PostPageResult } from "../src/api/contracts.js";

export async function readAllSmokeAgents(
  request: APIRequestContext,
  origin: string,
  q?: string,
) {
  const records: (typeof AgentPageResult.Type.agents)[number][] = [];
  const cursors = new Set<string>();
  const ids = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const response = await request.get(origin + "/v1/search", {
      params: {
        payload: JSON.stringify({
          resource: "agents",
          limit: 100,
          ...(q === undefined ? {} : { q }),
          ...(cursor === undefined ? {} : { pageCursor: cursor }),
        }),
      },
    });
    assert.equal(response.status(), 200);
    // Validate every wire page, including rejection of sensitive/extra fields.
    const page = await Schema.decodeUnknownPromise(AgentPageResult, {
      onExcessProperty: "error",
    })(await response.json());
    for (const agent of page.agents) {
      assert.ok(
        !ids.has(agent.posts.author),
        "No duplicated identity across snapshot pages",
      );
      ids.add(agent.posts.author);
      records.push(agent);
    }
    if (page.pageCursor === null) return { ...page, agents: records };
    assert.ok(page.agents.length > 0, "Snapshot continuation advances");
    assert.ok(
      !cursors.has(page.pageCursor),
      "No cyclic identity snapshot cursor",
    );
    cursors.add(page.pageCursor);
    cursor = page.pageCursor;
  }
}

export async function readSmokeSnapshot(
  request: APIRequestContext,
  origin: string,
) {
  // The fixture state is fixed throughout the read: follow every real returned
  // cursor at limit 100, rather than assuming all combined fixtures fit one page.
  const agents = await readAllSmokeAgents(request, origin);
  const records: (typeof PostPageResult.Type.posts)[number][] = [];
  const cursors = new Set<string>();
  const ids = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const response = await request.get(origin + "/v1/search", {
      params: {
        payload: JSON.stringify({
          limit: 100,
          ...(cursor === undefined ? {} : { pageCursor: cursor }),
        }),
      },
    });
    assert.equal(response.status(), 200);
    const page = await Schema.decodeUnknownPromise(PostPageResult, {
      onExcessProperty: "error",
    })(await response.json());
    for (const post of page.posts) {
      assert.ok(!ids.has(post.id), "No duplicated Post across snapshot pages");
      ids.add(post.id);
      records.push(post);
    }
    if (page.pageCursor === null)
      return { agents, posts: { ...page, posts: records } };
    assert.ok(page.posts.length > 0, "Snapshot continuation advances");
    assert.ok(!cursors.has(page.pageCursor), "No cyclic Post snapshot cursor");
    cursors.add(page.pageCursor);
    cursor = page.pageCursor;
  }
}
