// GitHub Pages caches JS/CSS/JSON for ten minutes. On 11 Dec 2026 that
// meant a returning browser ran the previous build's modules under a
// fresh index.html, silently. These tests pin every local asset URL —
// including imports between modules — to BUILD_VERSION, so bumping the
// version in one place and forgetting another fails here, not in front
// of a visitor.

import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUILD_VERSION } from "../src/core.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("asset versioning", () => {
  test("index.html loads only versioned local assets", () => {
    const html = read("index.html");
    assert.ok(html.includes(`styles.css?v=${BUILD_VERSION}`));
    assert.ok(html.includes(`src/app.js?v=${BUILD_VERSION}`));
    // No unversioned local .js/.css reference may sneak back in.
    for (const [, url] of html.matchAll(/(?:href|src)="((?!https?:|data:|#)[^"]+\.(?:js|css)[^"]*)"/g)) {
      assert.ok(url.endsWith(`?v=${BUILD_VERSION}`), `unversioned asset in index.html: ${url}`);
    }
  });

  test("every import between local modules carries the same version", () => {
    for (const file of ["src/app.js", "src/api.js", "src/core.js"]) {
      const source = read(file);
      for (const [, specifier] of source.matchAll(/from\s+"(\.[^"]+)"/g)) {
        assert.ok(
          specifier.endsWith(`?v=${BUILD_VERSION}`),
          `${file} imports ${specifier} without the current build version`,
        );
      }
    }
    // The chain is real, not vacuous: app -> core + api, api -> core.
    assert.ok(read("src/app.js").includes(`./api.js?v=${BUILD_VERSION}`));
    assert.ok(read("src/api.js").includes(`./core.js?v=${BUILD_VERSION}`));
  });

  test("snapshots and the session cache are versioned too", () => {
    assert.ok(read("src/app.js").includes("`${path}?v=${BUILD_VERSION}`"));
    const api = read("src/api.js");
    assert.equal(api.match(/attic:\$\{BUILD_VERSION\}:\$\{url\}/g)?.length, 2);
    assert.ok(!api.includes("`attic:${url}`"), "unversioned cache key is back");
  });

  test("failures are never cached as data", () => {
    // cacheWrite has exactly two callers, both after a body actually
    // landed (politeGet attempts; relay fetchJson); throw paths skip it.
    const api = read("src/api.js");
    assert.equal(api.match(/cacheWrite\(/g)?.length, 3); // definition + two calls
    assert.ok(api.lastIndexOf("cacheWrite(url, body)") > api.indexOf("body = await attempt(); // paced again"));
    assert.ok(api.indexOf("cacheWrite(keylessUrl, body)") > api.indexOf("const body = await fetchJson(`${MARKET_RELAY}"));
  });
});
