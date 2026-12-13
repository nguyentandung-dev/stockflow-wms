// Static catalog coverage guard. Reads source only; never reads local configuration or evidence.
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../src');
const catalogSource = fs.readFileSync(path.join(root, 'shared/i18n/vi.ts'), 'utf8');
const catalog = JSON.parse(catalogSource.slice(catalogSource.indexOf(' = ') + 3));
const errors = [];
let messages = 0;
function scan(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'i18n') scan(file); continue; }
    if (!/\.tsx?$/.test(file) || file.endsWith('.test.ts')) continue;
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(source) === 't' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        const key = node.arguments[0].text; messages++;
        if (!Object.hasOwn(catalog, key)) errors.push(path.relative(root, file) + ': missing key ' + JSON.stringify(key));
      }
      if (ts.isJsxText(node) && /[A-Za-z]/.test(node.text) && !['English', 'Tiếng Việt', 'StockFlow WMS'].includes(node.text.trim())) errors.push(path.relative(root, file) + ': untranslated JSX text ' + node.text.trim());
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
scan(root);
for (const [key, value] of Object.entries(catalog)) {
  if (!value.trim()) errors.push('Empty Vietnamese value: ' + key);
  const placeholders = text => [...text.matchAll(/\{(\d+)\}/g)].map(match => match[1]).sort().join(',');
  if (placeholders(key) !== placeholders(value)) errors.push('Placeholder mismatch: ' + key);
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log(`i18n coverage: ${messages} literal uses, ${Object.keys(catalog).length} catalog entries; coverage and placeholders PASS.`);
