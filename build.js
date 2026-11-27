// Builds dist/bot-probe.min.js from src/bot-probe.js and puts the same code
// into the Tag Manager import file. Run: npm run build
const fs = require("fs"), path = require("path");
const { minify } = require("terser");
const root = __dirname;

(async () => {
  const src = fs.readFileSync(path.join(root, "src", "bot-probe.js"), "utf8");
  const out = await minify(src, { compress: true, mangle: true, ecma: 5 });
  // Tag Manager reads {{...}} in a Custom HTML tag as a variable reference.
  if (out.code.includes("{{")) throw new Error("built code contains {{, which Tag Manager would treat as a variable");
  fs.writeFileSync(path.join(root, "dist", "bot-probe.min.js"), out.code);

  const importFile = path.join(root, "gtm", "bot-probe-gtm-import.json");
  const container = JSON.parse(fs.readFileSync(importFile, "utf8"));
  const tag = container.containerVersion.tag.find(t => t.name === "Bot probe - script");
  if (!tag) throw new Error('import file has no "Bot probe - script" tag');
  tag.parameter.find(p => p.key === "html").value = "<script>\n" + out.code + "</script>";
  fs.writeFileSync(importFile, JSON.stringify(container, null, 2) + "\n");

  const gz = require("zlib").gzipSync(out.code).length;
  console.log("dist/bot-probe.min.js: " + out.code.length + " bytes, " + gz + " gzipped");
})().catch(e => { console.error(e.message); process.exit(1); });
