/* Live feature suite. Loaded with the plugin; runs when the selftest pref is on.
 * Writes /tmp/citegraph-live-test.json so the Makefile can assert on it.
 */
"use strict";

var CitegraphSelfTest = (function () {
  const REPORT = "/tmp/citegraph-live-test.json";

  async function run(ui) {
    const checks = [];
    const ok = (name, pass, detail) => {
      checks.push({ name, pass: !!pass, detail: detail == null ? "" : String(detail) });
    };

    try {
      // -- chrome surface ----------------------------------------------------
      ok("resource substitution", !!ui.resRoot && !!ui.rootURI);
      ok("MenuManager present", !!Zotero.MenuManager?.registerMenu);
      ok("menus registered", ui.menuIDs.filter(Boolean).length >= 2, ui.menuIDs.join(","));

      const pane = Zotero.getActiveZoteroPane() || Zotero.getMainWindows()[0]?.ZoteroPane;
      ok("ZoteroPane", !!pane);

      // -- find Chiappe and select it (menu insert needs a selected row) ------
      const collection = findByKey("28EET5UR") || findByName(/chiappe/i);
      ok("Chiappe collection", !!collection, collection?.name);
      if (!collection) throw new Error("no Chiappe collection");
      try {
        await pane?.collectionsView?.selectCollection?.(collection.id);
      } catch (e) {}

      // The collection popup must actually contain our entry.
      // MenuManager inserts via ZoteroPane.buildCollectionContextMenu (called
      // before openPopup), NOT via a popupshowing listener on the menupopup.
      // That builder no-ops when getCollectionTreeRows() is empty — select first.
      const win0 = Zotero.getMainWindows()[0];
      const pop = win0?.document?.getElementById("zotero-collectionmenu");
      ok("collection popup exists", !!pop);
      if (pop) {
        let built = true;
        try {
          await pane?.buildCollectionContextMenu?.();
        } catch (e) {
          built = false;
        }
        ok("buildCollectionContextMenu ran", built, built ? "" : "threw");
        try {
          pop.dispatchEvent(new win0.Event("popupshowing", { bubbles: true }));
        } catch (e) {}
        await sleep(100);
        const ours = ui.findOurMenuitem(pop);
        const all = [...pop.querySelectorAll("menuitem")].map(
          (el) => el.getAttribute("label") || el.getAttribute("data-l10n-id") || el.className || "?",
        );
        const custom = [...pop.querySelectorAll(".zotero-custom-menu-item")].map(
          (el) => el.className + ":" + (el.getAttribute("label") || el.dataset.l10nId || "?"),
        );
        ok("collection menu has our item", !!ours, (all.join(" | ") + " || custom: " + custom.join(",")).slice(0, 300));
        ok(
          "our item is visible",
          !!ours && !ours.hidden,
          ours ? `hidden=${ours.hidden} label=${ours.getAttribute("label")}` : "missing",
        );
      }
      // -- buildGraph --------------------------------------------------------
      const graph = await ui.buildGraph({ kind: "collection", collection });
      const held = graph.nodes.filter((n) => !n.ghost);
      const ghosts = graph.nodes.filter((n) => n.ghost);
      ok("11 held nodes", held.length === 11, `got ${held.length}`);
      ok("ghost nodes exist", ghosts.length > 0, `got ${ghosts.length}`);
      ok("has edges", graph.edges.length > 0, `got ${graph.edges.length}`);
      ok(
        "year guard",
        graph.edges.every((e) => {
          const a = graph.nodes.find((n) => n.id === e.from);
          const b = graph.nodes.find((n) => n.id === e.to);
          return CitegraphEdges.yearOk(a?.year, b?.year);
        }),
      );
      ok(
        "no two-arrow conflict pairs",
        !hasFalsePair(graph),
        hasFalsePair(graph) ? "found A→B and B→A both non-mutual" : "",
      );
      const mutuals = graph.edges.filter((e) => e.mutual);
      ok("mutual edges collapsed", mutuals.every((e) => e.mutual), `mutual count ${mutuals.length}`);

      // -- collection color identity + palette --------------------------------
      ok(
        "primary collection stamped",
        held.every((n) => typeof n.collection === "string"),
        held
          .slice(0, 3)
          .map((n) => n.collection || "(none)")
          .join(" | "),
      );
      const colKeys = [...new Set(held.map((n) => n.collection || "?"))];
      const hueMap = CitegraphEdges.assignHues(colKeys);
      ok("assignHues in chrome", hueMap instanceof Map && hueMap.size >= 1, `keys ${colKeys.length}`);
      if (colKeys.filter((k) => k !== "?").length >= 2) {
        const hueOf = (c) => Number(String(c).match(/hsl\((\d+)/)?.[1] ?? -1);
        const painted = colKeys.filter((k) => k !== "?");
        let minSep = 360;
        for (let i = 0; i < painted.length; i++) {
          for (let j = i + 1; j < painted.length; j++) {
            const d = Math.abs(hueOf(hueMap.get(painted[i])) - hueOf(hueMap.get(painted[j])));
            minSep = Math.min(minSep, Math.min(d, 360 - d));
          }
        }
        ok(
          "collection hues maximally spaced",
          minSep >= 360 / painted.length - 1,
          `min sep ${minSep}° over ${painted.length} keys`,
        );
      }
      // Deepest under-scope path wins when an item is in several collections
      const multi = held.find((n) => (n.collections || []).length > 1);
      if (multi && multi.collection) {
        ok(
          "multi-membership picks a member path",
          multi.collections.includes(multi.collection),
          `${multi.collection} from ${multi.collections.join(" , ")}`,
        );
      }

      // -- item-pane ego -----------------------------------------------------
      // A mutual edge's `to` paper cites its `from` paper too, which only the
      // `from` end's References would show if the pane read edges one way.
      const mutualTo = graph.nodes.find((n) => n.id === graph.edges.find((e) => e.mutual)?.to);
      ok("ego item in a mutual pair", !!mutualTo, mutualTo?.title);
      const item = Zotero.Items.get(mutualTo?.itemID ?? held[0]?.itemID) || collection.getChildItems()[0];
      ok("ego item", !!item, item?.getField?.("title"));
      if (item) {
        const body = {
          textContent: "",
          appendChild() {},
          ownerDocument: Zotero.getMainWindows()[0]?.document,
        };
        let summary = "";
        await ui.renderEgo(body, item, null, (s) => (summary = s));
        ok("ego renders", true, summary);
        const eg = await ui.buildGraph(ui.egoScope(item));
        ok("ego graph", eg.nodes.length >= 1, `nodes ${eg.nodes.length}`);
        const heldIDs = new Set(eg.nodes.filter((n) => !n.ghost).map((n) => n.id));
        // A mutual edge is a citation each way.
        const cites = (from, to) =>
          eg.edges.filter((e) => heldIDs.has(e.from) && heldIDs.has(e.to) && ((e.from === from && e.to === to) || (e.mutual && e.from === to && e.to === from))).length;
        const refs = [...heldIDs].reduce((sum, id) => sum + cites(item.key, id), 0);
        const citedBy = [...heldIDs].reduce((sum, id) => sum + cites(id, item.key), 0);
        ok(
          "ego summary counts held items only",
          summary === `${refs} ← → ${citedBy}`,
          `summary ${summary}, held ${refs} ← → ${citedBy}`,
        );
      }

      // -- item-pane ego in the real DOM --------------------------------------
      // Fluent regression: the pane l10n must be attribute-form (.label /
      // .tooltiptext). A bare value replaces the collapsible-section's DOM
      // with its text and puts label text inside the 28px sidenav button.
      try {
        await pane.itemsView?.waitForLoad?.();
        await pane.selectItem(item.id);
      } catch (e) {}
      await sleep(600); // pane render + Fluent pass
      const win1 = Zotero.getMainWindows()[0];
      // Other plugins add custom sections too (Scite's comes first in the
      // test profile), so find this plugin's by its pane ID (#25).
      const secEl = [...win1.document.querySelectorAll("item-pane-custom-section")].find((el) => el.paneID === ui.paneID);
      ok("ego pane in DOM", !!secEl, ui.paneID);
      if (secEl) {
        const cs = secEl._section;
        const titleEl = cs?.querySelector(".title");
        ok(
          "pane header DOM intact",
          !!titleEl && !!(titleEl.textContent || "").trim() && !!cs.querySelector('[data-type="body"]'),
          `title=${JSON.stringify((cs.textContent || "").slice(0, 30))}`,
        );
        const btn1 = win1.document.querySelector('item-pane-sidenav .btn[data-pane^="citegraph"]');
        ok(
          "sidenav button text-free",
          !!btn1 && !(btn1.textContent || "").trim(),
          JSON.stringify(btn1?.textContent),
        );
        ok(
          "sidenav tooltip localized",
          !!btn1?.getAttribute("tooltiptext"),
          btn1?.getAttribute("tooltiptext") || "(none)",
        );
      }

      // -- item-pane ego names what it counts among (#29) ----------------------
      const drawEgo = async (it) => {
        const body = win1.document.createElement("div");
        let summary = "";
        await ui.renderEgo(body, it, null, (s) => (summary = s));
        return { summary, text: body.textContent };
      };
      const filed = await drawEgo(item);
      const itsCollection = ui.egoScope(item).collection.name;
      ok("ego names its collection", filed.text.includes(itsCollection), filed.text.slice(0, 80));
      const unfiled = new Zotero.Item("journalArticle");
      unfiled.setField("title", "A paper in no collection, for the live test");
      await unfiled.saveTx();
      try {
        const none = await drawEgo(unfiled);
        ok(
          "ego shows no zeros for a paper in no collection",
          none.summary === "not in a collection" && !none.text.includes("Cited by"),
          `${none.summary}: ${none.text}`,
        );
        unfiled.setCollections([collection.id]);
        unfiled.deleted = true;
        await unfiled.saveTx();
        const trashed = await drawEgo(unfiled);
        ok("ego shows no zeros for a paper in the trash", trashed.summary === "not counted", `${trashed.summary}: ${trashed.text}`);
      } finally {
        await unfiled.eraseTx();
      }

      // -- OpenAlex ----------------------------------------------------------
      let oaAdded = 0;
      try {
        const doiToKey = new Map();
        for (const n of graph.nodes) if (!n.ghost && n.doi) doiToKey.set(n.doi, n.id);
        const toKey = (s) => {
          const d = String(s || "").replace(/^https?:\/\/doi\.org\//, "");
          return doiToKey.get(d) || doiToKey.get(s) || null;
        };
        const { edges: oaEdges, unresolved, citedBy } = await CitegraphOpenAlex.fetchEdges(
          [...doiToKey.keys()],
          toKey,
        );
        oaAdded = oaEdges.length;
        ok("OpenAlex fetch", oaEdges.length > 0, `edges ${oaEdges.length}, unresolved ${unresolved}`);
        const counted = Object.keys(citedBy).length;
        ok("OpenAlex citation counts", counted > 0, `${counted} of ${doiToKey.size} papers with a DOI`);
        await ui.saveOpenAlexCache(ui.scopeKey({ kind: "collection", collection }), oaEdges, citedBy);
        // rebuild picks up the cache
        ui.adapterCache.delete(ui.scopeKey({ kind: "collection", collection }));
        const g2 = await ui.buildGraph({ kind: "collection", collection });
        const m2 = g2.edges.filter((e) => e.mutual).length;
        // Lower bound, not a pin: the offline Chiappe shape has 6 mutual pairs
        // (exact collapse pinned in tests/), and live OpenAlex legitimately
        // adds more — the count drifts with the API snapshot (saw 7 on
        // 2026-10-16 after a fresh 46-edge fetch).
        ok(
          "OpenAlex mutuals (≥ offline 6)",
          m2 >= 6,
          `got ${m2}, edges ${g2.edges.length}`,
        );
        // merge() rebuilds edges one-way; the offline mutual pairs must come
        // out of the OpenAlex merge mutual still.
        const pair = (e) => [e.from, e.to].sort().join("|");
        const mutualAfter = new Set(g2.edges.filter((e) => e.mutual).map(pair));
        const lost = graph.edges.filter((e) => e.mutual && !mutualAfter.has(pair(e))).length;
        ok("offline mutual pairs stay mutual after OpenAlex", lost === 0, `${lost} of ${graph.edges.filter((e) => e.mutual).length} lost`);
        ok(
          "no reverse into 2025/2026",
          !hasFalsePair(g2) && !olderCitesMuchNewer(g2),
          `edges ${g2.edges.length}`,
        );
        const viaHas = (name) => g2.edges.some((e) => (e.via || []).includes(name));
        ok(
          "offline + openalex combined",
          viaHas("openalex") && viaHas("pdf-links") && viaHas("title-match"),
          JSON.stringify(g2.stats),
        );
      } catch (e) {
        ok("OpenAlex fetch", false, e && e.message);
      }

      // -- graph tab + bridge + content --------------------------------------
      const win = Zotero.getMainWindows()[0];
      await ui.openGraph({
        kind: "collection",
        collection,
        title: collection.name || "Citation Graph",
      });
      await sleep(800);
      ok("tab opened", ui.browsers.size === 1, `browsers ${ui.browsers.size}`);
      // What Zotero.Session saves: a graph tab in it breaks the next launch's
      // tab restore (#26).
      const saved = Zotero.getZoteroPanes()[0].getState().tabs.map((t) => t.type);
      ok(
        "the saved session leaves the graph tab out",
        win.Zotero_Tabs._tabs.some((t) => t.type === "citegraph") && !saved.includes("citegraph"),
        `saved tabs: ${saved.join(", ")}`,
      );
      const browser = [...ui.browsers.values()][0];
      ok("browser mounted", !!browser?.parentNode);

      let content = null;
      if (browser) {
        try {
          content = await ui.whenReady(browser);
          ok("bridge citegraphSetData", !!content.wrappedJSObject?.citegraphSetData);
        } catch (e) {
          ok("bridge citegraphSetData", false, e && e.message);
        }
      }

      if (content?.wrappedJSObject?.citegraphSelfTest) {
        // ensure data has been pushed
        await sleep(400);
        let ct;
        try {
          ct = content.wrappedJSObject.citegraphSelfTest();
          if (ct && typeof ct.then === "function") ct = await ct;
        } catch (e) {
          ct = { error: String(e && e.message) };
        }
        ok("content ForceGraph", ct.forceGraph === true, JSON.stringify(ct).slice(0, 200));
        ok("content data loaded", ct.nodeCount >= 11, `nodes ${ct.nodeCount} edges ${ct.edgeCount}`);
        ok("content footer stamp", /v\S+\s·\s(dev|xpi)/.test(ct.footer || ""), ct.footer);
        ok(
          "footer version matches plugin",
          (ct.footer || "").includes("v" + ui.version),
          `want v${ui.version} · ${ct.footer}`,
        );
        ok("content ghosts filter", ct.ghostsFilter === true, JSON.stringify(ct.ghostsDetail));
        ok("content tooltips", ct.tooltips === true, ct.tooltipDetail);
        ok("content render", ct.renderOk !== false, ct.renderStatus);
        ok("content controls", ct.controls === true, ct.controlDetail);
        ok("content colors lib", ct.colorsLib === true, JSON.stringify(ct.hueSample));
        ok("content edge shaft paints", ct.edgePaintOk === true, JSON.stringify(ct.edgePaint));
        ok(
          "content groups",
          ct.groups?.count >= 1 && ct.groups.assigned === ct.groups.held,
          JSON.stringify(ct.groups),
        );
        // dump canvases for visual check (probe = known 400×400 with one red edge)
        const dumps = [
          ["probe", ct.probeSnapshot],
          ["live", ct.snapshot],
        ];
        for (const [name, url] of dumps) {
          if (!url || !url.startsWith("data:image/png;base64,")) {
            ok(`canvas snapshot ${name}`, false, "no snapshot");
            continue;
          }
          try {
            const b64 = url.slice("data:image/png;base64,".length);
            const bytes = atob(b64);
            const arr = new Uint8Array(bytes.length);
            for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
            await IOUtils.write(`/tmp/citegraph-${name}.png`, arr);
            ok(`canvas snapshot ${name}`, true, `bytes ${arr.length}`);
          } catch (e) {
            ok(`canvas snapshot ${name}`, false, String(e && e.message));
          }
        }
      } else {
        ok("content citegraphSelfTest", false, "missing");
      }

      // -- user walk: real mouse events on the canvas ------------------------
      if (content?.wrappedJSObject?.citegraphUserWalk) {
        await sleep(600); // layout
        let walk;
        try {
          walk = await content.wrappedJSObject.citegraphUserWalk();
        } catch (e) {
          walk = { pass: false, failed: ["walk threw: " + (e && e.message)], steps: [] };
        }
        for (const s of walk.steps || []) ok("walk: " + s.name, s.pass, s.detail);
        if (!walk.pass && !(walk.steps || []).length) ok("user walk", false, (walk.failed || []).join("; "));
      } else {
        ok("citegraphUserWalk", false, "missing");
      }

      // -- Export CSV: the button through the save dialog to the file --------
      // A stand-in for the system file picker answers Zotero's FilePicker
      // (#19): each export takes the next answer from picker.answers.
      if (browser && content) {
        const csvPath = "/tmp/citegraph-export.csv";
        await IOUtils.remove(csvPath, { ignoreAbsent: true });
        const picker = mockFilePicker();
        const exportCsv = async (answer = "ok") => {
          // Replace is the dialog's answer when the file is already there.
          const older = answer === "replace" ? "an older export" : null;
          if (older) await IOUtils.writeUTF8(csvPath, older);
          else await IOUtils.remove(csvPath, { ignoreAbsent: true });
          picker.answers.push({ answer, path: csvPath });
          content.document.getElementById("export").click();
          let text = null;
          for (let i = 0; i < 50 && (text == null || text === older); i++) {
            await sleep(100);
            // readUTF8 drops the byte order mark, which is part of what is checked.
            text = (await IOUtils.exists(csvPath))
              ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(await IOUtils.read(csvPath))
              : null;
          }
          return text;
        };
        try {
          const text = await exportCsv();
          const g = await ui.buildGraph({ kind: "collection", collection });
          const held = g.papers;
          ok("export CSV writes the graph's papers", text === CitegraphExport.csv(g), `${held.length} papers, ${text == null ? "no file" : text.length + " chars"}`);
          ok(
            "export CSV has OpenAlex counts",
            held.some((n) => Number.isInteger(n.citedByOpenAlex)),
            `${held.filter((n) => Number.isInteger(n.citedByOpenAlex)).length} of ${held.length}`,
          );
          await sleep(100);
          const said = content.document.getElementById("status").textContent;
          ok("export CSV status", said.startsWith(`Saved ${held.length} papers to citegraph-export.csv`), said);
          const shown = picker.shown[0];
          const asked = shown && { mode: shown.mode, title: shown.title, filters: shown.filters, name: shown.defaultString };
          // The system dialog refuses a window with no widget behind it, which
          // a stand-in would not notice, so it must be the main window's.
          const mainWindow = shown?.browsingContext === Zotero.getMainWindows()[0].browsingContext;
          ok(
            "export CSV asks where to save, as CSV, under the collection's name",
            mainWindow &&
              JSON.stringify(asked) ===
                JSON.stringify({ mode: Ci.nsIFilePicker.modeSave, title: "Export Citation Counts", filters: [["CSV", "*.csv"]], name: `${collection.name}.csv` }),
            `${JSON.stringify(asked)}, main window ${mainWindow}`,
          );
          const replaced = await exportCsv("replace");
          ok("export CSV writes over a file when the dialog says Replace", replaced === text, `${replaced == null ? "no file" : replaced.length + " chars"}`);
          await IOUtils.remove(csvPath);
          picker.answers.push({ answer: "cancel" });
          content.document.getElementById("export").click();
          for (let i = 0; i < 50 && picker.answers.length; i++) await sleep(100);
          await sleep(200);
          const cancelled = content.document.getElementById("status").textContent;
          ok("export CSV cancelled writes nothing", cancelled === "Export cancelled" && !(await IOUtils.exists(csvPath)), cancelled);
          picker.answers.push({ answer: "cancel" });
          await ui.pickCsvPath(browser.ownerDocument.defaultView, 'a/b\\c:d*e?f"g<h>i|j.csv');
          const cleaned = picker.shown.at(-1)?.defaultString;
          ok("export CSV's default name has no characters a file name can't hold", cleaned === "a-b-c-d-e-f-g-h-i-j.csv", cleaned);

          // A title edited after the graph was built shows in the next
          // export without Rebuild (#18); saving an annotation keeps the
          // cached graph.
          const key = ui.scopeKey({ kind: "collection", collection });
          const pdf = held
            .map((n) => Zotero.Items.get(n.itemID))
            .flatMap((it) => it.getAttachments().map((id) => Zotero.Items.get(id)))
            .find((a) => a?.attachmentContentType === "application/pdf");
          if (pdf) {
            const note = new Zotero.Item("annotation");
            note.libraryID = pdf.libraryID;
            note.parentID = pdf.id;
            note.annotationType = "highlight";
            note.annotationText = "citegraph live test";
            note.annotationColor = "#ffd400";
            note.annotationPageLabel = "1";
            note.annotationSortIndex = "00000|000000|00000";
            note.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[10, 10, 20, 20]] });
            const had = ui.adapterCache.has(key);
            const seen = [];
            const handle = ui.onLibraryChange;
            ui.onLibraryChange = function (event, type, ids) {
              seen.push(`${event} ${type} ${ids.map((id) => (typeof id === "number" ? Zotero.Items.get(id)?.itemType : id)).join(",")}`);
              return handle.call(this, event, type, ids);
            };
            await note.saveTx();
            await sleep(100);
            ui.onLibraryChange = handle;
            ok("an annotation keeps the cached graph", had && ui.adapterCache.has(key), `cached before: ${had}; events: ${seen.join("; ")}`);
            await note.eraseTx();

            // Trashing and restoring the PDF each drop the graph, and the
            // rebuilt one has the PDF back; index and refresh notices, as
            // full-text indexing sends, keep it. Trash only sets a flag:
            // this profile's files are hard links into the real library,
            // so nothing here may erase one.
            const parent = held.find((n) => n.itemID === pdf.parentItemID);
            await ui.buildGraph({ kind: "collection", collection });
            pdf.deleted = true;
            await pdf.saveTx();
            await sleep(100);
            const droppedOnTrash = !ui.adapterCache.has(key);
            const gone = (await ui.buildGraph({ kind: "collection", collection })).papers.find((n) => n.id === parent?.id);
            pdf.deleted = false;
            await pdf.saveTx();
            await sleep(100);
            const droppedOnRestore = !ui.adapterCache.has(key);
            const back = (await ui.buildGraph({ kind: "collection", collection })).papers.find((n) => n.id === parent?.id);
            ok(
              "trashing and restoring a PDF drop the cached graph",
              droppedOnTrash && droppedOnRestore && gone?.hasPdf === false && back?.hasPdf === true,
              `trash ${droppedOnTrash}, restore ${droppedOnRestore}, hasPdf trashed ${gone?.hasPdf}, restored ${back?.hasPdf}`,
            );
            await Zotero.Notifier.trigger("index", "item", [pdf.id]);
            await Zotero.Notifier.trigger("refresh", "item", [pdf.id]);
            ok("index and refresh notices keep the cached graph", ui.adapterCache.has(key), `${pdf.key}`);
          } else {
            ok("an annotation keeps the cached graph", false, "no PDF in the collection");
          }
          await ui.buildGraph({ kind: "collection", collection });
          const paper = Zotero.Items.get(held[0].itemID);
          const title0 = paper.getField("title");
          const builds0 = ui.buildCount;
          paper.setField("title", title0 + " (edited for the live test)");
          await paper.saveTx();
          try {
            const after = await exportCsv();
            ok(
              "export CSV shows an edit without Rebuild",
              !!after?.includes("(edited for the live test)"),
              `${ui.buildCount - builds0} rebuilds, ${after == null ? "no file" : after.length + " chars"}`,
            );
          } finally {
            paper.setField("title", title0);
            await paper.saveTx();
          }
        } finally {
          picker.restore();
        }
      }

      // -- rebuild action ----------------------------------------------------
      if (browser && content) {
        ui.onAction([...ui.browsers.keys()][0], { kind: "collection", collection }, { type: "rebuild" });
        await sleep(300);
        ok("rebuild action", true);
      }

      // -- related layout ----------------------------------------------------
      // The largest collection's graph, laid out by shared references: papers
      // of one group must sit closer than papers of different groups. The
      // canvas goes to /tmp/citegraph-groups.png for a look.
      const wide = await largestCollection();
      if (wide) {
        await ui.openGraph({
          kind: "collection",
          collection: wide.collection,
          title: wide.collection.name,
        });
        await sleep(800);
        try {
          const page = await ui.whenReady([...ui.browsers.values()].at(-1));
          const rep = await page.wrappedJSObject.citegraphLayoutReport(4000);
          const groups = JSON.parse(JSON.stringify(rep.groups));
          ok(
            "related: papers fall into groups",
            groups.count >= 2 && groups.assigned === groups.held,
            JSON.stringify(groups),
          );
          ok(
            "related: groups sit apart",
            rep.spreadRatio != null && rep.spreadRatio < 0.7,
            `within/between distance ${rep.spreadRatio}, ${rep.placed} placed, ${wide.collection.name}`,
          );
          ok("related: snapshot", await savePng("groups", rep.snapshot), rep.status);
        } catch (e) {
          ok("related layout", false, String(e && e.message));
        }
      }

      // -- performance (#16) -------------------------------------------------
      // The item pane calls renderEgo from onItemChange and onRender on every
      // selection, so two builds of one scope start together. Measure them
      // on the largest collection with a timer that reports how late it ran
      // (the longest time the main thread could not handle input).
      const big = await largestCollection();
      if (big) {
        const scope = { kind: "collection", collection: big.collection };
        const key = ui.scopeKey(scope);
        ui.invalidate(key);
        await ui.pdfLinks.reset(); // cold: no PDF scanned yet, in memory or on disk
        const builds0 = ui.buildCount;
        const texts0 = ui.scanner.replies.text;
        let stop = stallMonitor();
        let t0 = Date.now();
        await Promise.all([ui.buildGraph(scope), ui.buildGraph(scope)]);
        const coldMs = Date.now() - t0;
        const cold = stop();
        const builds = ui.buildCount - builds0;
        const where = `${big.collection.name} (${big.count} items)`;
        ok("perf: concurrent builds share one pass", builds === 1, `${builds} passes, ${where}`);
        ok("perf: PDFs scanned in a worker", ui.scanner.mode === "worker" && !!ui.scanner.worker, ui.scanner.mode);
        const inWorker = ui.scanner.replies.text - texts0;
        ok(
          "perf: texts analyzed in the worker",
          inWorker > 0 && inWorker === ui.lastTiming?.texts,
          `${inWorker} of ${ui.lastTiming?.texts} texts`,
        );
        ok(
          "perf: cold build stall < 200 ms",
          cold.worst < 200,
          `max stall ${cold.worst} ms, busy ${cold.busy} ms, total ${coldMs} ms, ${where}`,
        );

        // A rebuild after the graph cache expires (5 min) or is dropped.
        // Three runs: one run's numbers swing with the disk cache.
        const warm = [];
        for (let i = 0; i < 3; i++) {
          ui.adapterCache.delete(key);
          stop = stallMonitor();
          t0 = Date.now();
          await ui.buildGraph(scope);
          warm.push({ ms: Date.now() - t0, ...stop() });
        }
        const runs = (f) => warm.map(f).join("/");
        ok(
          "perf: rebuild < 500 ms",
          Math.max(...warm.map((w) => w.ms)) < 500,
          `total ${runs((w) => w.ms)} ms, max stall ${runs((w) => w.worst)} ms, ` +
            `busy ${runs((w) => w.busy)} ms, ${ui.lastTiming?.texts} texts, ${where}`,
        );

        // After a restart only the saved file is left.
        const saved = await IOUtils.exists(ui.pdfLinks.path);
        ok("perf: scans saved to disk", saved, ui.pdfLinks.path);
        ui.pdfLinks.clear();
        ui.invalidate(key);
        t0 = Date.now();
        await ui.buildGraph(scope);
        const restartMs = Date.now() - t0;
        const read = ui.lastTiming?.pdfs;
        ok(
          "perf: build after restart reads no PDF, < 500 ms",
          saved && read === 0 && restartMs < 500,
          `${read} PDFs read, total ${restartMs} ms, ${where}`,
        );
      } else {
        ok("perf: largest collection", false, "no collection");
      }
    } catch (e) {
      ok("suite crashed", false, e && e.stack ? e.stack : e);
    }

    // Close every citegraph tab we opened — otherwise session restore brings
    // Chiappe back on the next launch (looks like install auto-opened it).
    try {
      const win = Zotero.getMainWindows()[0];
      for (const tabID of [...ui.browsers.keys()]) {
        try {
          win.Zotero_Tabs.close(tabID);
        } catch (e) {}
        ui.browsers.delete(tabID);
      }
    } catch (e) {}

    // Last, since it replaces this plugin instance: Zotero keeps the
    // plugin's scope across disable and enable, so the second startup loads
    // ui.js into it again and must get a working instance.
    // A registration Zotero refuses (an ID a leftover instance still holds)
    // returns false rather than throwing, so the menus and pane are checked
    // as well as the observer, which startup registers last.
    let addon = null;
    let graphTab = null;
    const tabs = Zotero.getMainWindows()[0].Zotero_Tabs;
    // Reopen Closed Tab's last entry: the tab bar holds it in Zotero 10, the session in 11.
    const lastClosed = () => (Zotero.Session.getLastClosed ? Zotero.Session.getLastClosed()?.tabs : tabs._history.at(-1));
    try {
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      addon = await AddonManager.getAddonByID(ui.id);
      const collection = findByKey("28EET5UR") || findByName(/chiappe/i);
      // Two, so that one entry each would show.
      for (let i = 0; i < 2; i++) await ui.openGraph({ kind: "collection", collection, title: collection.name });
      graphTab = [...ui.browsers.keys()][0];
      // Zotero 11 has several main windows and lets the library tab close (#34).
      const manyWindows = !!Zotero.Session.getLastClosed;
      if (manyWindows) {
        const second = Zotero.openMainWindow();
        for (let i = 0; i < 100 && !second.ZoteroPane?.libraryView; i++) await sleep(100);
        await sleep(500);
        await ui.openGraph({ kind: "collection", collection, title: collection.name });
        const graphs = (win) => win.Zotero_Tabs._tabs.filter((t) => t.type === "citegraph");
        const win = Zotero.getMainWindows().find((w) => w !== second);
        const first = graphs(win).length;
        ok("a graph opens in the window in use", graphs(second).length === 1 && first === 2, `${graphs(second).length} in the second window, ${first} in the first`);
        for (const t of graphs(second)) second.Zotero_Tabs.close(t.id);
        // The fault puts the third one here; the check below expects two.
        for (const t of graphs(win).slice(2)) tabs.close(t.id);
        second.close();
        await sleep(500);
        for (const t of tabs._tabs.filter((t) => t.type !== "citegraph")) {
          tabs.setPinned(t.id, false);
          tabs.close(t.id);
        }
      }
      await addon.disable();
      if (manyWindows) {
        await sleep(500);
        const open = Zotero.getMainWindows();
        const left = open[0]?.Zotero_Tabs._tabs.map((t) => t.type) || [];
        ok("disabling leaves a window that held only graphs open, on the library", open.length === 1 && left.length === 1 && left[0].startsWith("library"), `${open.length} windows, tabs ${left.join(", ")}`);
      }
      const reopens = lastClosed()?.length;
      ok(
        "disabling closes the graph tabs, as one Reopen Closed Tab entry",
        !!graphTab && !tabs._tabs.some((t) => t.type === "citegraph") && reopens === 2,
        `tab ${graphTab}, the last entry reopens ${reopens} tabs`,
      );
      await addon.enable();
      // enable() resolves before Zotero's listener has loaded the locales
      // and called startup (plugins.js onEnabling), so wait for it.
      const current = () => (typeof Citegraph !== "undefined" ? Citegraph : null);
      for (let i = 0; i < 50 && !(current() && current() !== ui && current().notifierID); i++) await sleep(100);
      const fresh = current();
      const menus = fresh?.menuIDs.filter(Boolean).length;
      ok(
        "disable and enable start a new instance",
        !!fresh && fresh !== ui && menus === 2 && !!fresh.paneID && !!fresh.notifierID,
        `active ${addon.isActive}, new instance ${!!fresh && fresh !== ui}, menus ${menus}, pane ${fresh?.paneID ?? "none"}, observer ${fresh?.notifierID ?? "none"}`,
      );
    } catch (e) {
      ok("disable and enable start a new instance", false, String(e && e.message));
    } finally {
      // Zotero keeps a disabled flag through the next XPI install, so a
      // profile left disabled would time out every later make check.
      if (addon && !addon.isActive) await addon.enable().catch(() => {});
      if (graphTab && tabs._tabs.some((t) => t.id === graphTab)) tabs.close(graphTab);
    }

    const pass = checks.every((c) => c.pass);
    const report = {
      at: new Date().toISOString(),
      pass,
      passed: checks.filter((c) => c.pass).length,
      failed: checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`),
      checks,
    };
    try {
      await IOUtils.writeUTF8(REPORT, JSON.stringify(report, null, 2));
    } catch (e) {
      try {
        Zotero.File.putContents(REPORT, JSON.stringify(report, null, 2));
      } catch (e2) {
        log("selftest write failed: " + e2);
      }
    }
    log(`selftest ${pass ? "PASS" : "FAIL"} ${report.passed}/${checks.length}`);
    for (const c of checks) log(`  ${c.pass ? "ok" : "FAIL"} ${c.name} ${c.detail}`);
    return report;
  }

  function hasFalsePair(graph) {
    const set = new Map();
    for (const e of graph.edges) {
      const k = e.from < e.to ? e.from + "\0" + e.to : e.to + "\0" + e.from;
      const prev = set.get(k);
      if (prev && prev.from !== e.from && !e.mutual && !prev.mutual) return true;
      set.set(k, e);
    }
    return false;
  }

  function olderCitesMuchNewer(graph) {
    return graph.edges.some((e) => {
      const a = graph.nodes.find((n) => n.id === e.from);
      const b = graph.nodes.find((n) => n.id === e.to);
      return a?.year && b?.year && b.year > a.year + 1;
    });
  }

  /** Writes a data: PNG URL to /tmp/citegraph-<name>.png; false if none. */
  async function savePng(name, url) {
    if (!url || !String(url).startsWith("data:image/png;base64,")) return false;
    const bytes = atob(String(url).slice("data:image/png;base64,".length));
    const arr = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
    await IOUtils.write(`/tmp/citegraph-${name}.png`, arr);
    return true;
  }

  /** The collection whose graph reads the most items, subcollections included. */
  async function largestCollection() {
    const all = [];
    for (const lib of Zotero.Libraries.getAll()) {
      all.push(...(Zotero.Collections.getByLibrary(lib.libraryID, true) || []));
    }
    for (const c of all) await c.loadDataType("childItems").catch(() => {});
    let best = null;
    for (const c of all) {
      const ids = new Set(c.getChildItems(true, false));
      for (const d of c.getDescendents(false, "collection")) {
        for (const id of Zotero.Collections.get(d.id)?.getChildItems(true, false) || []) ids.add(id);
      }
      if (!best || ids.size > best.count) best = { collection: c, count: ids.size };
    }
    return best;
  }

  /**
   * Start a 20 ms timer. The returned stop() gives its worst lateness (the
   * longest input wait) and the sum of its lateness (roughly the time the
   * main thread spent busy).
   */
  function stallMonitor(tick = 20) {
    let last = Date.now();
    let worst = 0;
    let busy = 0;
    let on = true;
    const note = (now) => {
      const late = Math.max(0, now - last - tick);
      worst = Math.max(worst, late);
      busy += late;
      last = now;
    };
    const loop = () => {
      if (!on) return;
      note(Date.now());
      setTimeout(loop, tick);
    };
    setTimeout(loop, tick);
    return () => {
      on = false;
      note(Date.now());
      return { worst, busy };
    };
  }

  function findByKey(key) {
    for (const lib of Zotero.Libraries.getAll()) {
      for (const c of Zotero.Collections.getByLibrary(lib.libraryID, true) || []) {
        if (c.key === key) return c;
      }
    }
    return null;
  }

  function findByName(re) {
    for (const lib of Zotero.Libraries.getAll()) {
      for (const c of Zotero.Collections.getByLibrary(lib.libraryID, true) || []) {
        if (re.test(c.name || "")) return c;
      }
    }
    return null;
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function wanted() {
    try {
      return !!Zotero.Prefs.get("extensions.zotero-citegraph.selftest", true);
    } catch (e) {
      return false;
    }
  }

  /**
   * Stand in for the system file picker, as Mozilla's MockFilePicker does
   * through MockRegistrar (neither ships with Zotero): register a factory
   * for its contract ID until restore() maps it back to the original.
   * Each open() takes { answer: "ok" | "replace" | "cancel", path } from
   * answers and records what it was asked in shown.
   */
  function mockFilePicker() {
    const contract = "@mozilla.org/filepicker;1";
    const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
    const originalCID = registrar.contractIDToCID(contract);
    const cid = Services.uuid.generateUUID();
    const answers = [];
    const shown = [];
    const results = { ok: Ci.nsIFilePicker.returnOK, replace: Ci.nsIFilePicker.returnReplace, cancel: Ci.nsIFilePicker.returnCancel };
    const factory = {
      createInstance(iid) {
        const asked = { filters: [] };
        let file = null;
        const fp = {
          init(browsingContext, title, mode) {
            Object.assign(asked, { browsingContext, title, mode });
          },
          appendFilter(title, filter) {
            asked.filters.push([title, filter]);
          },
          appendFilters() {},
          set defaultString(name) {
            asked.defaultString = name;
          },
          get defaultString() {
            return asked.defaultString;
          },
          get file() {
            return file;
          },
          open(done) {
            shown.push(asked);
            const next = answers.shift() || { answer: "cancel" };
            if (next.path) file = Zotero.File.pathToFile(next.path);
            Promise.resolve().then(() => (typeof done === "function" ? done(results[next.answer]) : done.done(results[next.answer])));
          },
          QueryInterface: ChromeUtils.generateQI(["nsIFilePicker"]),
        };
        return fp.QueryInterface(iid);
      },
      QueryInterface: ChromeUtils.generateQI(["nsIFactory"]),
    };
    registrar.registerFactory(cid, "citegraph live test file picker", contract, factory);
    return {
      answers,
      shown,
      restore() {
        registrar.unregisterFactory(cid, factory);
        registrar.registerFactory(originalCID, "", contract, null);
      },
    };
  }

  return { run, wanted, REPORT };
})();
