const fs = require("node:fs");

function check(condition) {
  if (!condition) throw new Error("请检查插图和图注。每篇最多 4 幅，每幅 PNG 不超过 1 MB、长边不超过 1200 像素。");
}

// Only accept the browser's flattened raster. Never persist a URL, markup or scene.
function checkRaster(image) {
  const prefix = "data:image/png;base64,";
  check(typeof image === "string" && image.startsWith(prefix) && image.length < 1400000);
  const data = image.slice(prefix.length);
  const bytes = Buffer.from(data, "base64");
  check(bytes.length >= 57 && bytes.length <= 1024 * 1024 && bytes.toString("base64") === data);
  check(bytes.subarray(0, 16).toString("hex") === "89504e470d0a1a0a0000000d49484452");
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  check(w && h && w <= 1200 && h <= 1200);
  let pixels = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    offset += bytes.readUInt32BE(offset) + 12;
    if (type === "IDAT") pixels = true;
    if (type === "IEND") {
      check(pixels && offset === bytes.length && bytes.subarray(-12).toString("hex") === "0000000049454e44ae426082");
      return;
    }
  }
  check(false);
}

function prepareDrawings({ parts, figures }, content) {
  if (parts === undefined && figures === undefined) return { metadata: {}, images: [] };
  check(Array.isArray(figures) && figures.length >= 1 && figures.length <= 4);
  check(Array.isArray(parts) && parts.length === figures.length + 1 && parts.every(p => typeof p === "string"));
  check(parts.join("\n\n").trim() === content && content.length <= 30000);
  const images = [];
  const labels = figures.map(figure => {
    check(figure && typeof figure.caption === "string" && figure.caption.length <= 120);
    checkRaster(figure.image);
    images.push(figure.image);
    return { caption: figure.caption.trim() };
  });
  return { metadata: { parts, figures: labels }, images };
}

function removeDrawings(store, id) {
  if (/^solution-[\w-]+$/.test(id)) fs.rmSync(store.fileFor("solution-art-" + id), { force: true });
}

module.exports = { prepareDrawings, removeDrawings };
