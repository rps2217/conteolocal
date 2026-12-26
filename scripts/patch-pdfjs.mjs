import fs from 'node:fs';
import path from 'node:path';

const filesToPatch = [
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  'node_modules/pdfjs-dist/build/pdf.worker.mjs',
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
];

for (const relPath of filesToPatch) {
  const fullPath = path.resolve(relPath);
  if (!fs.existsSync(fullPath)) continue;

  let content = fs.readFileSync(fullPath, 'utf8');
  let patched = false;

  // Unminified version
  const unminTarget = 'buildCharCodeToWidth(widthsByGlyphName, properties) {\n    const widths = Object.create(null);';
  const unminRepl = 'buildCharCodeToWidth(widthsByGlyphName, properties) {\n    const widths = Object.create(null);\n    if (!widthsByGlyphName) return widths;';
  if (content.includes(unminTarget)) {
    content = content.replace(unminTarget, unminRepl);
    patched = true;
  }

  // Minified version
  const minTarget = 'buildCharCodeToWidth(e,t){const n=Object.create(null),a=t.differences,r=t.defaultEncoding;';
  const minRepl = 'buildCharCodeToWidth(e,t){const n=Object.create(null);if(!e)return n;const a=t.differences,r=t.defaultEncoding;';
  if (content.includes(minTarget)) {
    content = content.replace(minTarget, minRepl);
    patched = true;
  }

  if (patched) {
    fs.writeFileSync(fullPath, content, 'utf8');
    console.log(`Patched ${relPath}`);
  } else {
    console.log(`Already patched or target not found in ${relPath}`);
  }
}
