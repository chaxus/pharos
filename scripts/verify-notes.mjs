/**
 * Gate: the notes/ tree matches its own rules (notes/README.md).
 *
 * Checks, in order of how badly they bite:
 *   1. every note sits in a known {lifecycle}/{class} folder
 *   2. the `Status:` line agrees with the lifecycle folder — the failure mode that
 *      already happened twice here: a note whose body claimed "not shipped yet"
 *      months after it shipped
 *   3. `superseded` carries a reason, because that reason is what a reader comes for
 *   4. notes written after the format landed record the alternatives they beat
 *   5. postmortems open with a summary paragraph instead of a Status line
 *
 * Run: node scripts/verify-notes.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NOTES = join(ROOT, 'notes');

/** Closed set. Adding one means updating notes/README.md in the same change. */
const LIFECYCLES = ['proposed', 'implemented', 'superseded'];
const CLASSES = ['architecture', 'feature', 'process', 'testing'];

/** Notes first proposed on or after this date must record their rejected alternatives. */
const ALTERNATIVES_REQUIRED_FROM = '2026-08-10';
const ALTERNATIVES_HEADING = /^##+\s*.*(被否决|否决的方案|Alternatives considered|备选方案)/m;

const FILENAME = /^(\d{4}-\d{2}-\d{2})-[a-z0-9-]+\.md$/;

const errors = [];
const fail = (file, message) => errors.push(`${relative(ROOT, file)}: ${message}`);

/** Every markdown file under a directory, one level of nesting at a time. */
function filesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
}

function checkNote(file, lifecycle) {
  const name = file.split('/').pop();
  if (!FILENAME.test(name)) {
    fail(file, 'filename must be YYYY-MM-DD-kebab-title.md');
    return;
  }
  const text = readFileSync(file, 'utf8');
  const status = /^Status: (.*)$/m.exec(text);

  if (!status) {
    fail(file, `missing the "Status: ${lifecycle}" line below the H1`);
    return;
  }
  const value = status[1].trim();
  const [declared] = value.split('—').map((part) => part.trim());

  if (declared !== lifecycle) {
    fail(file, `Status says "${declared}" but the note sits in ${lifecycle}/ — move the file or fix the line`);
  }
  if (lifecycle === 'superseded' && !value.includes('—')) {
    fail(file, 'a superseded note must say what replaced it: "Status: superseded — <reason>"');
  }
  const date = FILENAME.exec(name)[1];
  if (date >= ALTERNATIVES_REQUIRED_FROM && !ALTERNATIVES_HEADING.test(text)) {
    fail(file, 'missing the rejected-alternatives section (see notes/README.md)');
  }
}

for (const entry of readdirSync(NOTES)) {
  const full = join(NOTES, entry);
  if (!statSync(full).isDirectory()) continue;

  if (entry === 'postmortem') {
    for (const file of filesUnder(full)) {
      const text = readFileSync(file, 'utf8');
      if (/^Status: /m.test(text)) fail(file, 'a postmortem carries a summary paragraph, not a Status line');
    }
    continue;
  }

  if (!LIFECYCLES.includes(entry)) {
    fail(full, `unknown lifecycle folder — expected one of ${LIFECYCLES.join(' / ')} or postmortem`);
    continue;
  }

  for (const klass of readdirSync(full)) {
    const classDir = join(full, klass);
    if (!statSync(classDir).isDirectory()) {
      fail(classDir, `a note must live in a class folder, not directly under ${entry}/`);
      continue;
    }
    if (!CLASSES.includes(klass)) {
      fail(classDir, `unknown class folder — expected one of ${CLASSES.join(' / ')}`);
      continue;
    }
    for (const file of filesUnder(classDir)) checkNote(file, entry);
  }
}

if (errors.length > 0) {
  console.error(`verify-notes: ${errors.length} problem(s)\n`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
console.log('verify-notes: ok');
