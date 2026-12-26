// Run locally with Playwright and Chrome. Keep the generated base64 outside the public site.
const { chromium } = require("playwright");
const fs = require("node:fs");
const { gzipSync } = require("node:zlib");
const path = require("node:path");

(async () => {
  const file = fs.readFileSync(process.argv[2]).toString("base64");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    for (const script of [
      "vendor/fflate.min.js",
      "academy/pages/sop/workbook.js",
    ]) {
      await page.addScriptTag({
        path: path.resolve(__dirname, "../apps", script),
      });
    }
    const view = await page.evaluate((file) => {
      const book = SopBook.open(file);
      return {
        names: book.names,
        sheets: book.names.map((_, i) => book.layout(i).toJSON()),
      };
    }, file);
    process.stdout.write(
      gzipSync(JSON.stringify(view), { level: 9 }).toString("base64"),
    );
  } finally {
    await browser.close();
  }
})();
