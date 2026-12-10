/* Citation Graph for Zotero. */

var Citegraph;
var resProto;

function install() {}
function uninstall() {}

function log(msg) {
  Zotero.debug(`Citation Graph: ${msg}`);
}

/**
 * Load one of the plugin's scripts into this scope, past the script cache,
 * as Zotero loads bootstrap.js. The update path of #24 skips Zotero's cache
 * flush, so a cached copy would run the previous version's code.
 */
function loadScript(url) {
  Services.scriptloader.loadSubScriptWithOptions(url, { ignoreCache: true });
}

async function startup({ id, version, rootURI }, reason) {
  // When the plugin was disabled as Zotero started and enabled later, an
  // update calls no shutdown and keeps this scope, so the last instance may
  // still be running (#24). Zotero runs the previous version's bootstrap.js
  // then, so this, like loadScript below, helps from the release after the
  // one that adds it.
  try {
    Citegraph?.shutdown();
  } catch (e) {
    log("shutting down the previous instance: " + e);
  }
  Citegraph = null;

  // Serve content over resource://citegraph/ (same as Zotero's own reader pages).
  // chrome:// via registerChrome also works, but the returned handle must be
  // retained or the package silently unregisters.
  resProto = Services.io
    .getProtocolHandler("resource")
    .QueryInterface(Ci.nsIResProtocolHandler);
  resProto.setSubstitution("citegraph", Services.io.newURI(rootURI));

  loadScript(rootURI + "edges.js");
  loadScript(rootURI + "pdfscan.js");
  loadScript(rootURI + "openalex.js");
  loadScript(rootURI + "export.js");
  loadScript(rootURI + "ui.js");

  Citegraph = new CitegraphUI({ rootURI, id, version, resRoot: "citegraph" });
  await Citegraph.startup(reason);

  // make check only. A sentinel file (not a pref) arms the suite — prefs stick
  // in prefs.js and caused install to auto-open the Chiappe graph.
  try {
    const path = "/tmp/citegraph-armed";
    if (await IOUtils.exists(path)) {
      await IOUtils.remove(path);
      loadScript(rootURI + "selftest.js");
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
