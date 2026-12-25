/* OpenAlex citation fetch. Explicit action only — never automatic. */
"use strict";

var CitegraphOpenAlex = (function () {
  const API = "https://api.openalex.org/works";
  const RETRY_MS = 7500; // Zotero 11's default

  /**
   * Emit edges among held items from OpenAlex reference lists, and each held
   * work's citation count across OpenAlex.
   * Two passes: index every work first, then walk reference lists (a reference
   * can point at an item in a later batch).
   * @param {string[]} dois  held-item DOIs (normalized)
   * @param {(idOrDoi: string) => ?string} toKey  → item key
   * @returns {{edges, unresolved: number, citedBy: Object<string, number>,
   *   requests: number, failed: number, unanswered: string[]}}
   *   citedBy: lower-case DOI → OpenAlex cited_by_count (the largest, where
   *   OpenAlex has two works for one DOI); failed: requests that got no answer;
   *   unanswered: the DOIs those asked for
   */
  async function fetchEdges(dois, toKey, mailto) {
    const idToKey = new Map();
    const citedBy = {};
    const works = [];
    let unresolved = 0;
    let requests = 0;
    let failed = 0;
    const unanswered = [];

    for (let i = 0; i < dois.length; i += 15) {
      const batch = dois.slice(i, i + 15).filter((d) => /^10\.\d{4,9}\//.test(d));
      if (!batch.length) continue;
      // OpenAlex: field name once, values pipe-separated. `doi:a|doi:b` is a 400.
      // A comma separates filters unless its value is in double quotes.
      const filter = "doi:" + batch.map((d) => (d.includes(",") ? `"${d}"` : d)).join("|");
      const url =
        `${API}?filter=${encodeURIComponent(filter)}` +
        `&select=id,doi,referenced_works,cited_by_count&per-page=25` +
        (mailto ? `&mailto=${encodeURIComponent(mailto)}` : "");
      let json;
      requests++;
      try {
        json = await getJson(url);
      } catch (e) {
        unresolved += batch.length;
        failed++;
        unanswered.push(...batch);
        continue;
      }
      for (const w of json.results || []) {
        works.push(w);
        const doi = String(w.doi || "").replace(/^https?:\/\/doi\.org\//i, "");
        const from = toKey(doi) || toKey(w.id);
        if (from && w.id) idToKey.set(w.id, from);
        else unresolved++;
        if (doi && Number.isInteger(w.cited_by_count)) {
          const d = doi.toLowerCase();
          citedBy[d] = Math.max(citedBy[d] ?? 0, w.cited_by_count);
        }
      }
    }

    const edges = [];
    for (const w of works) {
      const doi = String(w.doi || "").replace(/^https?:\/\/doi\.org\//i, "");
      const from = toKey(doi) || toKey(w.id);
      if (!from) continue;
      for (const ref of w.referenced_works || []) {
        const to = idToKey.get(ref) || toKey(ref);
        if (to && to !== from) {
          edges.push({
            from,
            to,
            via: "openalex",
            confidence: 0.98,
            evidence: { openalexId: ref },
          });
        }
      }
    }
    return { edges, unresolved, citedBy, requests, failed, unanswered };
  }

  /**
   * The saved citations that still hold for a graph's papers: both are in
   * it, each under a DOI OpenAlex answered for, so a corrected DOI drops the
   * citations of the wrong one (#28). Saves from before 0.1.10 have no
   * citedBy to check the DOIs against.
   */
  function currentEdges(saved, papers) {
    const doiOf = new Map(papers.map((n) => [n.id, n.doi]));
    const holds = (id) => doiOf.has(id) && (!saved.citedBy || doiOf.get(id) in saved.citedBy);
    return saved.edges.filter((e) => holds(e.from) && holds(e.to));
  }

  /**
   * What to save after a fetch: its result, with the last save's counts and
   * citations for the papers whose request failed (#31).
   * @returns {{edges, citedBy: Object<string, ?number>}}  a null count: the
   *   last save had the paper's citations but, being older than 0.1.10, no count
   */
  function keepUnanswered(fetched, saved, papers) {
    const citedBy = { ...fetched.citedBy };
    for (const doi of fetched.unanswered) {
      if (!saved.citedBy) citedBy[doi] = null;
      else if (doi in saved.citedBy) citedBy[doi] = saved.citedBy[doi];
    }
    const unanswered = new Set(fetched.unanswered);
    const lost = new Set(papers.filter((n) => unanswered.has(n.doi)).map((n) => n.id));
    const kept = currentEdges(saved, papers).filter((e) => lost.has(e.from) || lost.has(e.to));
    return { edges: [...fetched.edges, ...kept], citedBy };
  }

  async function getJson(url) {
    if (typeof Zotero !== "undefined" && Zotero.HTTP) {
      // Zotero 10 would retry for an hour, or for as long as OpenAlex asks,
      // which is hours once its daily limit is used up.
      const xhr = await Zotero.HTTP.request("GET", url, {
        responseType: "json",
        noRetryOnThrottle: true,
        errorDelayMax: RETRY_MS,
      });
      return xhr.response;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  return { fetchEdges, currentEdges, keepUnanswered };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = CitegraphOpenAlex;
}
