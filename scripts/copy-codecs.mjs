import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const dracoSrc = path.join(root, "node_modules/three/examples/jsm/libs/draco/gltf");
const basisSrc = path.join(root, "node_modules/three/examples/jsm/libs/basis");
const dracoDst = path.join(root, "public/codecs/draco");
const basisDst = path.join(root, "public/codecs/basis");

function copyDir(src, dst) {
  if (!fs.existsSync(src)) {
    console.warn(`[copy-codecs] Missing source dir: ${src}`);
    return;
  }
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isFile()) {
      fs.copyFileSync(path.join(src, entry.name), path.join(dst, entry.name));
    }
  }
}

copyDir(dracoSrc, dracoDst);
copyDir(basisSrc, basisDst);
console.log("[copy-codecs] Draco & Basis codecs synced to public/codecs/");
