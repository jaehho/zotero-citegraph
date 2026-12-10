"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../addon/openalex.js");

function answering(body) {
  return async () => ({ ok: true, json: async () => body });
}

test("fetchEdges: citation counts by DOI, the larger where OpenAlex has two works for one", async (t) => {
  t.mock.method(globalThis, "fetch", answering({
    results: [
      { id: "W1", doi: "https://doi.org/10.1234/ab", cited_by_count: 2, referenced_works: [] },
      { id: "W2", doi: "https://doi.org/10.1234/ab", cited_by_count: 250, referenced_works: [] },
      { id: "W3", doi: "https://doi.org/10.1234/cd", cited_by_count: 0, referenced_works: ["W1"] },
    ],
  }));
  const keys = { "10.1234/ab": "A", "10.1234/cd": "C" };
  const r = await O.fetchEdges(["10.1234/ab", "10.1234/cd"], (d) => keys[d] || null);
  assert.deepEqual(r.citedBy, { "10.1234/ab": 250, "10.1234/cd": 0 });
  assert.deepEqual(r.edges.map((e) => [e.from, e.to]), [["C", "A"]]);
  assert.equal(r.failed, 0);
});

test("fetchEdges: a request that fails counts as failed, not as an empty answer", async (t) => {
  t.mock.method(globalThis, "fetch", async () => ({ ok: false, status: 429 }));
  const dois = Array.from({ length: 20 }, (_, i) => `10.1234/x${i}`);
  const r = await O.fetchEdges(dois, () => null);
  assert.equal(r.requests, 2);
  assert.equal(r.failed, 2);
  assert.deepEqual(r.edges, []);
});
