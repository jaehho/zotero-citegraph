"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const X = require("../addon/export.js");

function graph() {
  return {
    nodes: [
      { id: "A", title: "Walking, turning", creators: ["Chiappe", "Seelig"], year: 2010, doi: "10.1/a", citedByOpenAlex: 412 },
      { id: "B", title: 'The "fly" connectome', creators: ["Dorkenwald"], year: 2024, doi: "10.1/b" },
      { id: "C", title: "Line\nbreak", creators: [], year: null, doi: null },
      { id: "doi:10.9/x", title: "10.9/x", ghost: true },
    ],
    edges: [
      { from: "B", to: "A" },
      { from: "A", to: "C", mutual: true },
      { from: "B", to: "doi:10.9/x" },
    ],
  };
}

test("citationCounts: a mutual edge counts both ways, a ghost never", () => {
  const c = X.citationCounts(graph());
  assert.deepEqual(Object.fromEntries(c), {
    A: { refs: 1, citers: 2 },
    B: { refs: 1, citers: 0 },
    C: { refs: 1, citers: 1 },
  });
});

test("rows: one per library paper, OpenAlex blank where not fetched", () => {
  const r = X.rows(graph());
  assert.deepEqual(r[0], X.HEADER);
  assert.equal(r.length, 4);
  assert.deepEqual(r[1], ["Walking, turning", "Chiappe; Seelig", 2010, "10.1/a", 1, 2, 412]);
  assert.equal(r[2][6], undefined);
});

test("csv: byte order mark, CRLF, and quoted fields", () => {
  const text = X.csv(graph());
  assert.ok(text.startsWith("\ufeffTitle,Authors,Year,DOI,"));
  assert.ok(text.endsWith("\r\n"));
  const lines = text.slice(1).split("\r\n");
  assert.equal(lines[1], '"Walking, turning",Chiappe; Seelig,2010,10.1/a,1,2,412');
  assert.equal(lines[2], '"The ""fly"" connectome",Dorkenwald,2024,10.1/b,1,0,');
  assert.equal(lines[3], '"Line\nbreak",,,,1,1,');
});
