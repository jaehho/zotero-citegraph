/* A graph's library papers as CSV, one row each with its citation counts.
 * Pure JS — loaded by the plugin and in node --test.
 */
"use strict";

var CitegraphExport = (function () {
  const HEADER = [
    "Title",
    "Authors",
    "Year",
    "DOI",
    "References in library",
    "Cited by in library",
    "Cited by (OpenAlex)",
  ];

  /**
   * How many library papers each library paper cites, and how many cite it.
   * A mutual edge stands for a citation each way, so it counts for both papers.
   * Ghosts (cited works not in the library) count for neither.
   * @returns {Map<string, {refs: number, citers: number}>} held id -> counts
   */
  function citationCounts(graph) {
    const counts = new Map(
      graph.nodes.filter((n) => !n.ghost).map((n) => [n.id, { refs: 0, citers: 0 }]),
    );
    const cite = (from, to) => {
      if (!counts.has(from) || !counts.has(to)) return;
      counts.get(from).refs++;
      counts.get(to).citers++;
    };
    for (const e of graph.edges) {
      cite(e.from, e.to);
      if (e.mutual) cite(e.to, e.from);
    }
    return counts;
  }

  /** The header, then a row per library paper, in the graph's order. */
  function rows(graph) {
    const counts = citationCounts(graph);
    const papers = graph.nodes.filter((n) => !n.ghost);
    return [
      HEADER,
      ...papers.map((n) => [
        n.title,
        (n.creators || []).filter(Boolean).join("; "),
        n.year,
        n.doi,
        counts.get(n.id).refs,
        counts.get(n.id).citers,
        n.citedByOpenAlex,
      ]),
    ];
  }

  // RFC 4180: a field holding a comma, quote or line break is quoted, with
  // its quotes doubled.
  function field(v) {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /**
   * The CSV text: CRLF line ends, and a byte order mark first, as Zotero's
   * own CSV export writes, so Excel reads it as UTF-8.
   */
  function csv(graph) {
    return "\ufeff" + rows(graph).map((r) => r.map(field).join(",") + "\r\n").join("");
  }

  return { HEADER, citationCounts, rows, csv };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = CitegraphExport;
}
