// Failure metadata only. Never serialize errors, attachments, output or configuration.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const frontend = path.resolve(__dirname, '..');
const tests = path.join(frontend, 'e2e');
const marker = path.resolve(frontend, '../backend/logs/phase137/pipeline/playwright-summary-reported.json');
const matchers = new Set([
  'toBe', 'toEqual', 'toStrictEqual', 'toContain', 'toContainEqual', 'toMatch', 'toMatchObject',
  'toBeTruthy', 'toBeFalsy', 'toBeNull', 'toBeUndefined', 'toBeDefined', 'toHaveLength',
  'toBeGreaterThan', 'toBeGreaterThanOrEqual', 'toBeLessThan', 'toBeLessThanOrEqual',
  'toBeVisible', 'toBeHidden', 'toBeEnabled', 'toBeDisabled', 'toBeEditable', 'toBeFocused',
  'toBeChecked', 'toBeEmpty', 'toBeInViewport', 'toHaveText', 'toContainText', 'toHaveValue',
  'toHaveValues', 'toHaveAttribute', 'toHaveURL', 'toHaveTitle', 'toHaveCount', 'toHaveClass',
  'toHaveCSS', 'toHaveId', 'toHaveJSProperty', 'toHaveAccessibleName', 'toHaveAccessibleDescription', 'toHaveRole',
]);

const focusControls = new Set([
  'CURRENT_PASSWORD', 'NEW_PASSWORD', 'CONFIRM_PASSWORD', 'SHOW_TOGGLE', 'SUBMIT', 'VALIDATION_ALERT', 'OTHER',
]);
const focusTypes = new Set(['PASSWORD', 'TEXT', 'OTHER']);

function validatedFocus(row) {
  if (!row || Object.keys(row).sort().join(',') !== 'active,after,before,events' ||
      !focusControls.has(row.active) || !focusTypes.has(row.before) || !focusTypes.has(row.after) ||
      !Array.isArray(row.events) || row.events.length > 16) return null;
  if (!row.events.every(event => Array.isArray(event) && event.length === 3 &&
      ['focusin', 'focusout'].includes(event[0]) && focusControls.has(event[1]) && focusControls.has(event[2]))) return null;
  return { before: row.before, after: row.after, active: row.active, events: row.events };
}

function focusMetadata(location, result) {
  if (location?.file !== 'frontend/e2e/password-management.spec.ts' ||
      location.title !== 'self password guidance, byte boundary and fresh login in en') return null;
  const description = result.annotations?.find(annotation => annotation.type === 'password-show-focus')?.description;
  if (typeof description !== 'string' || description.length > 2048) return null;
  try { return validatedFocus(JSON.parse(description)); } catch { return null; }
}

function publish(text, assertions = [], focus = null) {
  const records = assertions.filter(row => row && Object.keys(row).length).slice(0, 20);
  try {
    if (process.env.GITHUB_STEP_SUMMARY) {
      const details = records.length ? 'Playwright assertion metadata\n\n```json\n' + records.map(row => JSON.stringify(row)).join('\n') + '\n```\n' : '';
      const focusDetails = focus ? '\nEN Show Password focus (event, target, active element)\n\n```json\n' + JSON.stringify(focus) + '\n```\n' : '';
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + details + focusDetails, 'utf8');
    }
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ reported: true, assertions: records, focus }) + '\n');
  } catch { /* Diagnostics must never replace the original test result. */ }
  for (const row of records) console.log('PLAYWRIGHT_ASSERTION ' + JSON.stringify(row));
  if (focus) console.log('PLAYWRIGHT_PASSWORD_FOCUS ' + JSON.stringify(focus));
}

function assertionMetadata(location) {
  // Derive the matcher from an imported expect() call in source, never from an error message/stack.
  try {
    if (!location || typeof location.file !== 'string') return null;
    const file = fs.realpathSync(location.file);
    const relative = path.relative(fs.realpathSync(tests), file);
    if (relative.startsWith('..') || path.isAbsolute(relative) || !/^[A-Za-z0-9_./-]+\.spec\.ts$/.test(relative)) return null;
    const record = { file: 'frontend/e2e/' + relative.replaceAll('\\', '/') };
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) return record;
    const line = location.line;
    if (!Number.isInteger(line) || line < 1 || line > source.getLineStarts().length) return record;
    const expectNames = new Set();
    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === '@playwright/test') {
        const bindings = statement.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const entry of bindings.elements) if ((entry.propertyName ?? entry.name).text === 'expect') expectNames.add(entry.name.text);
        }
      }
    }
    let position;
    if (location.column !== undefined) {
      if (!Number.isInteger(location.column) || location.column < 1) return record;
      position = source.getLineStarts()[line - 1] + location.column - 1;
      const end = source.getLineStarts()[line] ?? source.end;
      if (position >= end) return record;
    }
    const candidates = [];
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const matcher = node.expression.name.text;
        let subject = node.expression.expression;
        while (ts.isPropertyAccessExpression(subject) && subject.name.text === 'not') subject = subject.expression;
        if (ts.isCallExpression(subject)) {
          const callee = subject.expression;
          const importedExpect = ts.isIdentifier(callee) && expectNames.has(callee.text);
          const modifiedExpect = ts.isPropertyAccessExpression(callee) && ['soft', 'poll'].includes(callee.name.text) && ts.isIdentifier(callee.expression) && expectNames.has(callee.expression.text);
          const assertionLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          const start = ts.isAwaitExpression(node.parent) ? node.parent.getStart(source) : node.getStart(source);
          const matchesLocation = position === undefined ? assertionLine === line : start <= position && position < node.end;
          if ((importedExpect || modifiedExpect) && matchesLocation && (location.matcher === undefined || location.matcher === matcher)) candidates.push({ line: assertionLine, matcher });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    if (candidates.length === 1) {
      record.line = candidates[0].line;
      if (matchers.has(candidates[0].matcher)) record.matcher = candidates[0].matcher;
    }
    return record;
  } catch { return null; }
}
function category(error, status) {
  if (status === 'timedOut') return 'timeout';
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/browserType\.launch|Executable doesn't exist|Host system is missing dependencies|browser.*closed/i.test(message)) return 'browser_setup';
  if (/expect\(|AssertionError/.test(message)) return 'assertion';
  if (/TimeoutError|timed out|timeout.*exceeded/i.test(message)) return 'timeout';
  if (/net::ERR_|ECONNREFUSED|ENOTFOUND/.test(message)) return 'network';
  return 'test_error';
}
function setupStage(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/No tests found/.test(message)) return 'test discovery';
  if (/webServer|config\.webServer/.test(message)) return 'preview server startup';
  if (category(error) === 'browser_setup') return 'browser launch';
  if (/Cannot find module|Cannot find package|SyntaxError/.test(message)) return 'configuration or test loading';
  return 'Playwright runner setup';
}
function metadata(test) {
  // Location and title must originate in the selected source, not an error payload.
  try {
    const file = fs.realpathSync(test.location.file);
    const relative = path.relative(fs.realpathSync(tests), file);
    if (relative.startsWith('..') || path.isAbsolute(relative) || !/^[A-Za-z0-9_./-]+\.spec\.ts$/.test(relative)) return null;
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const line = test.location.line;
    if (!Number.isInteger(line) || line < 1) return null;
    let valid = false;
    const literals = new Set();
    function collect(node) {
      if (ts.isStringLiteral(node) && /^[A-Za-z0-9 _-]{1,80}$/.test(node.text)) literals.add(node.text);
      ts.forEachChild(node, collect);
    }
    collect(source);
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    function visit(node) {
      if (ts.isCallExpression(node) && /^(?:test|it)(?:\.(?:only|skip|fixme))?$/.test(node.expression.getText(source))) {
        const title = node.arguments[0];
        const sourceLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        if (sourceLine === line && title) {
          if (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title)) valid ||= title.text === test.title;
          else if (ts.isTemplateExpression(title)) {
            // Dynamic titles may use only bounded string literals present in this source.
            const choice = '(?:' + [...literals].map(escape).join('|') + ')';
            const pattern = '^' + escape(title.head.text) + title.templateSpans.map(span => choice + escape(span.literal.text)).join('') + '$';
            valid ||= literals.size > 0 && new RegExp(pattern).test(test.title);
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    if (!valid || test.title.length > 240 || /[\r\n\u0000-\u001f]/.test(test.title)) return null;
    return { title: test.title, file: 'frontend/e2e/' + relative.replaceAll('\\', '/'), line };
  } catch { return null; }
}
const escapeCell = value => String(value).replace(/[\\|`<>\[\]*_]/g, character => '\\' + character);

class SanitizedReporter {
  constructor() { this.started = 0; this.failures = new Map(); this.assertions = new Map(); this.setup = 'Playwright runner setup'; }
  printsToStdio() { return true; }
  onTestBegin() { this.started++; }
  onError(error) { this.setup = setupStage(error); }
  onStepEnd(test, _result, step) {
    if (step.category === 'expect' && step.error) {
      const assertion = assertionMetadata(step.location);
      if (assertion) this.assertions.set(test.id, assertion);
    }
  }
  onTestEnd(test, result) {
    if (result.status === test.expectedStatus || result.status === 'skipped') { this.failures.delete(test.id); this.assertions.delete(test.id); return; }
    const location = metadata(test);
    this.failures.set(test.id, {
      ...(location ?? { title: '[source metadata unavailable]', file: '[unavailable]', line: '-' }),
      category: category(result.errors?.[0], result.status),
      assertion: this.assertions.get(test.id) ?? assertionMetadata(result.errors?.[0]?.location),
      focus: focusMetadata(location, result),
    });
  }
  onEnd(result) {
    if (result.status === 'passed') return;
    if (!this.started) { publish('Playwright failed setup stage: ' + this.setup + '\n\n'); return; }
    if (!this.failures.size) { publish('Playwright failed stage: test execution (failure metadata unavailable)\n\n'); return; }
    const rows = [...this.failures.values()].slice(0, 20);
    publish('Playwright failure diagnostics\n\n| Test title | Relative source file | Line | Error category |\n| --- | --- | --- | --- |\n' +
      rows.map(row => '| ' + [row.title, row.file, row.line, row.category].map(escapeCell).join(' | ') + ' |').join('\n') + '\n\n',
      rows.map(row => row.assertion), rows.find(row => row.focus)?.focus);
  }
}
module.exports = SanitizedReporter;

// Called only when the CI subprocess fails before a reporter summary is available.
if (require.main === module) {
  const stage = { browser_install: 'Chromium installation', browser: 'Playwright runner setup' }[process.argv[2]];
  if (stage && !fs.existsSync(marker)) publish('Playwright failed setup stage: ' + stage + '\n\n');
  else if (stage) {
    try {
      const saved = JSON.parse(fs.readFileSync(marker, 'utf8'));
      if (Array.isArray(saved.assertions)) for (const row of saved.assertions.slice(0, 20)) {
        if (typeof row?.file !== 'string' || !/^frontend\/e2e\/[A-Za-z0-9_./-]+\.spec\.ts$/.test(row.file)) continue;
        const validated = assertionMetadata({ ...row, file: path.resolve(frontend, '..', row.file) });
        if (validated) console.log('PLAYWRIGHT_ASSERTION ' + JSON.stringify(validated));
      }
      const focus = validatedFocus(saved.focus);
      if (focus) console.log('PLAYWRIGHT_PASSWORD_FOCUS ' + JSON.stringify(focus));
    } catch { /* Invalid/stale diagnostics are omitted; the failing stage remains authoritative. */ }
  }
}
