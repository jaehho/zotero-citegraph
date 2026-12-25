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

test("fetchEdges: a DOI with a comma goes in quotes, and a failed request names its DOIs", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(new URL(url).searchParams.get("filter"));
    return { ok: false, status: 400 };
  });
  const r = await O.fetchEdges(["10.1234/ab", "10.1234/c,d"], () => null);
  assert.deepEqual(asked, ['doi:10.1234/ab|"10.1234/c,d"']);
  assert.deepEqual(r.unanswered, ["10.1234/ab", "10.1234/c,d"]);
});

const paper = (id) => ({ id, doi: "10.1234/" + id });
const cites = (from, to) => ({ from, to, via: "openalex", confidence: 0.98 });
const pairs = (edges) => edges.map((e) => `${e.from}>${e.to}`);
const counts = (ids) => Object.fromEntries(ids.map((id) => ["10.1234/" + id, 7]));

test("currentEdges: a corrected DOI or a paper no longer there drops its saved citations", () => {
  const saved = { edges: [cites("a", "b"), cites("b", "c")], citedBy: counts(["a", "b", "c"]) };
  assert.deepEqual(pairs(O.currentEdges(saved, ["a", "b", "c"].map(paper))), ["a>b", "b>c"]);
  assert.deepEqual(pairs(O.currentEdges(saved, [{ id: "a", doi: "10.1234/right" }, paper("b"), paper("c")])), ["b>c"]);
  assert.deepEqual(pairs(O.currentEdges(saved, [{ id: "a", doi: null }, paper("b")])), []);
  const before0110 = { edges: saved.edges };
  assert.deepEqual(pairs(O.currentEdges(before0110, [paper("a"), paper("b")])), ["a>b"]);
});

test("keepUnanswered: papers of a failed request keep their last counts and citations", () => {
  const papers = ["a", "b", "c", "d"].map(paper);
  const saved = {
    edges: [cites("a", "b"), cites("b", "a"), cites("b", "c"), cites("c", "a")],
    citedBy: counts(["a", "b", "c", "d"]),
  };
  // b's request failed; c no longer cites a, and now cites d.
  const fetched = { edges: [cites("c", "d")], citedBy: { "10.1234/a": 9, "10.1234/c": 9, "10.1234/d": 9 }, unanswered: ["10.1234/b"] };
  const r = O.keepUnanswered(fetched, saved, papers);
  assert.deepEqual(pairs(r.edges), ["c>d", "a>b", "b>a", "b>c"]);
  assert.deepEqual(r.citedBy, { "10.1234/a": 9, "10.1234/b": 7, "10.1234/c": 9, "10.1234/d": 9 });
  assert.deepEqual(O.currentEdges(r, papers), r.edges);

  const old = O.keepUnanswered(fetched, { edges: saved.edges }, papers);
  assert.equal(O.currentEdges(old, papers).length, 4, "a save without counts keeps its citations too");
});
