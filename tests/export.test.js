"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../addon/edges.js");
const X = require("../addon/export.js");

// D is in the scope but has no link, so it is a paper and not a node.
function graph() {
  const A = { id: "A", title: "Walking, turning", authors: ["Chiappe, E.", "Seelig, J."], year: 2010, doi: "10.1/a", citedByOpenAlex: 412 };
  const B = { id: "B", title: 'The "fly" connectome', authors: ["Dorkenwald, S."], year: 2024, doi: "10.1/b" };
  const C = { id: "C", title: "Line\nbreak", authors: [], year: null, doi: null };
  const D = { id: "D", title: "Unlinked", authors: [], year: 2001, doi: "10.1/d" };
  return {
    nodes: [A, B, C, { id: "doi:10.9/x", title: "10.9/x", ghost: true }],
    papers: [A, B, C, D],
    edges: [
      { from: "B", to: "A" },
      { from: "A", to: "C", mutual: true },
      { from: "B", to: "doi:10.9/x" },
    ],
  };
}

test("heldCitations: a mutual edge lists each paper under the other's both, a ghost nowhere", () => {
  const c = E.heldCitations(graph());
  assert.deepEqual(Object.fromEntries(c), {
    A: { refs: ["C"], citers: ["B", "C"] },
    B: { refs: ["A"], citers: [] },
    C: { refs: ["A"], citers: ["A"] },
    D: { refs: [], citers: [] },
  });
});

test("countCitedHere: a mutual edge counts for both ends", () => {
  const g = graph();
  E.countCitedHere(g);
  assert.deepEqual(
    g.nodes.map((n) => [n.id, n.citedHere]),
    [["A", 2], ["B", 0], ["C", 1], ["doi:10.9/x", 1]],
  );
});

test("rows: one per paper of the scope, linked or not, OpenAlex blank where not fetched", () => {
  const r = X.rows(graph());
  assert.deepEqual(r[0], X.HEADER);
  assert.equal(r.length, 5);
  assert.deepEqual(r[1], ["Walking, turning", "Chiappe, E.; Seelig, J.", 2010, "10.1/a", 1, 2, 412]);
  assert.equal(r[2][6], undefined);
  assert.deepEqual(r[4], ["Unlinked", "", 2001, "10.1/d", 0, 0, undefined]);
});

test("csv: byte order mark, CRLF, and quoted fields", () => {
  const text = X.csv(graph());
  assert.ok(text.startsWith("﻿Title,Authors,Year,DOI,"));
  assert.ok(text.endsWith("\r\n"));
  const lines = text.slice(1).split("\r\n");
  assert.equal(lines[1], '"Walking, turning","Chiappe, E.; Seelig, J.",2010,10.1/a,1,2,412');
  assert.equal(lines[2], '"The ""fly"" connectome","Dorkenwald, S.",2024,10.1/b,1,0,');
  assert.equal(lines[3], '"Line\nbreak",,,,1,1,');
});

test("buildGraph: every item of the scope is a paper; only linked ones are nodes", async () => {
  const items = [
    { key: "A", title: "Alpha paper on walking", year: 2010, doi: "10.1234/alpha5" },
    { key: "B", title: "Beta paper on flight", year: 2020, extra: "cites 10.1234/alpha5" },
    { key: "D", title: "Delta paper alone", year: 2001 },
  ];
  const adapter = {
    listItems: async () => items,
    getAttachments: async () => [],
    getPdfLinkUris: async () => [],
    getAttachmentText: async () => null,
  };
  const g = await E.buildGraph(adapter, { includeGhosts: true });
  assert.deepEqual(g.papers.map((n) => n.id), ["A", "B", "D"]);
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["A", "B"]);
  assert.equal(g.papers.find((n) => n.id === "A").citedHere, 1);
});

test("addEdges: a mutual pair stays mutual, an only-OpenAlex paper is drawn, cited here is recounted", () => {
  const paper = (id, year) => ({ id, key: id, title: id, year, ghost: false, citedHere: 0 });
  const [A, B, C, D] = [paper("A", 2010), paper("B", 2010), paper("C", 2015), paper("D", 2020)];
  const strong = (from, to, via) => ({ from, to, via, confidence: 0.98, evidence: null });
  const g = {
    nodes: [A, B, C],
    papers: [A, B, C, D],
    edges: [{ ...strong("A", "B", ["pdf-links"]), via: ["pdf-links"], evidence: [], mutual: true }],
  };
  // OpenAlex lists neither direction of A-B; it adds C -> A and D -> C.
  E.addEdges(g, [strong("C", "A", "openalex"), strong("D", "C", "openalex")]);
  const ab = g.edges.find((e) => [e.from, e.to].sort().join() === "A,B");
  assert.equal(ab.mutual, true);
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["A", "B", "C", "D"]);
  assert.deepEqual([A, B, C, D].map((n) => n.citedHere), [2, 1, 1, 0]);
});
