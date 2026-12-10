/* Citation Graph for Zotero. */

var Citegraph;
var resProto;

function install() {}
function uninstall() {}

function log(msg) {
  Zotero.debug(`Citation Graph: ${msg}`);
}

async function startup({ id, version, rootURI }, reason) {
  // An update of a plugin enabled after Zotero started calls no shutdown and
  // keeps this scope, so the last instance may still be running (#24).
  // Zotero runs the previous version's bootstrap.js then, so this helps
  // from the release after the one that adds it.
  Citegraph?.shutdown();
  Citegraph = null;

  // Serve content over resource://citegraph/ (same as Zotero's own reader pages).
  // chrome:// via registerChrome also works, but the returned handle must be
  // retained or the package silently unregisters.
  resProto = Services.io
    .getProtocolHandler("resource")
    .QueryInterface(Ci.nsIResProtocolHandler);
  resProto.setSubstitution("citegraph", Services.io.newURI(rootURI));

  Services.scriptloader.loadSubScript(rootURI + "edges.js");
  Services.scriptloader.loadSubScript(rootURI + "pdfscan.js");
  Services.scriptloader.loadSubScript(rootURI + "openalex.js");
  Services.scriptloader.loadSubScript(rootURI + "export.js");
  Services.scriptloader.loadSubScript(rootURI + "ui.js");

  Citegraph = new CitegraphUI({ rootURI, id, version, resRoot: "citegraph" });
  await Citegraph.startup(reason);

  // make check only. A sentinel file (not a pref) arms the suite — prefs stick
  // in prefs.js and caused install to auto-open the Chiappe graph.
  try {
    const path = "/tmp/citegraph-armed";
    if (await IOUtils.exists(path)) {
      await IOUtils.remove(path);
      Services.scriptloader.loadSubScript(rootURI + "selftest.js");
      setTimeout(() => {
        void CitegraphSelfTest.run(Citegraph).catch((e) => log("selftest: " + e));
      }, 1500);
    }
  } catch (e) {
    log("selftest gate: " + e);
  }
}

function shutdown() {
  Citegraph?.shutdown();
  Citegraph = null;
  try {
    resProto?.setSubstitution("citegraph", null);
  } catch (e) {}
  resProto = null;
}

function onMainWindowLoad({ window }) {
  Citegraph?.attach(window);
}

function onMainWindowUnload({ window }) {
  Citegraph?.detach(window);
}
