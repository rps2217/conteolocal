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
  let replaced = 0;

  // Handles both unminified and all minified variable names across all builds
  const regex = /buildCharCodeToWidth\s*\(([a-zA-Z0-9_$]+)\s*,\s*([a-zA-Z0-9_$]+)\)\s*\{\s*const\s+([a-zA-Z0-9_$]+)\s*=\s*Object\.create\(null\);?/g;

  content = content.replace(regex, (match, p1, p2, outVar) => {
    // If already guarded, skip
    if (match.includes('if(!' + p1 + ')')) return match;
    replaced++;
    return `buildCharCodeToWidth(${p1},${p2}){const ${outVar}=Object.create(null);if(!${p1})return ${outVar};`;
  });

  if (replaced > 0) {
    fs.writeFileSync(fullPath, content, 'utf8');
    console.log(`Successfully patched ${relPath} (${replaced} occurrence)`);
  } else {
    console.log(`Already patched: ${relPath}`);
  }
}
