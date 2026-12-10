/* A graph's papers as CSV, one row each with its citation counts.
 * Pure JS — loaded by the plugin and in node --test.
 */
"use strict";

var CitegraphExport = (function () {
  const Edges = typeof CitegraphEdges !== "undefined" ? CitegraphEdges : require("./edges.js");

  const HEADER = [
    "Title",
    "Authors",
    "Year",
    "DOI",
    "References (in this export)",
    "Cited by (in this export)",
    "Cited by (OpenAlex)",
  ];

  /**
   * The header, then a row per paper of the graph's scope (its collection
   * with subcollections, or the selected items), linked or not, in the
   * library's order. "In this export" counts only those papers.
   */
  function rows(graph) {
    const cites = Edges.heldCitations(graph);
    const papers = graph.papers || graph.nodes.filter((n) => !n.ghost);
    return [
      HEADER,
      ...papers.map((n) => [
        n.title,
        (n.authors || []).filter(Boolean).join("; "),
        n.year,
        n.doi,
        cites.get(n.id).refs.length,
        cites.get(n.id).citers.length,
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
   * The CSV text: a byte order mark first, as Zotero's own CSV export
   * writes, so Excel reads it as UTF-8; CRLF line ends, as RFC 4180 has.
   */
  function csv(graph) {
    return "\ufeff" + rows(graph).map((r) => r.map(field).join(",") + "\r\n").join("");
  }

  return { HEADER, rows, csv };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = CitegraphExport;
}
