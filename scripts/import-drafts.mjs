import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(label + ' must be an object');
  }
  return value;
}

function nonempty(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(label + ' must contain text');
  }
  return value.trim();
}

function languageFields(value, label) {
  const lesson = record(value, label);
  const { options } = lesson;
  if (!Array.isArray(options) || options.length < 2) {
    throw new Error(label + ' needs at least two answer options');
  }
  const cleanOptions = options.map((option, index) => nonempty(option, label + ' option ' + (index + 1)));
  if (new Set(cleanOptions.map(option => option.toLowerCase())).size !== cleanOptions.length) {
    throw new Error(label + ' contains duplicate answer options');
  }
  return {
    title: nonempty(lesson.title, label + ' title'),
    text: nonempty(lesson.text, label + ' reading'),
    narrationScript: nonempty(lesson.narrationScript, label + ' narration'),
    question: nonempty(lesson.question, label + ' checkpoint question'),
    options: cleanOptions,
  };
}

function validateDraft(value, catalog, label) {
  const course = record(value, label);
  const id = nonempty(course.id, label + ' id');
  if (!/^course-[a-z0-9-]{1,73}$/.test(id)) throw new Error(label + ' has an invalid course id');
  const category = nonempty(course.category, label + ' category');
  const { hours } = course;
  if (!Number.isInteger(hours) || hours < 1 || hours > 100 ||
      !catalog.some(entry => !entry.regulated && entry.category === category && entry.hours === hours)) {
    throw new Error(label + ' does not match an educational catalog category and duration');
  }
  if (!Array.isArray(course.lessons) || !course.lessons.length) throw new Error(label + ' has no lessons');
  const lessons = course.lessons.map((value, index) => {
    const name = label + ', lesson ' + (index + 1);
    const en = languageFields(value, name + ' (English)');
    const es = languageFields(value.es, name + ' (Spanish)');
    const { minutes, correct } = value;
    if (!Number.isInteger(minutes) || minutes < 1) throw new Error(name + ' has invalid minutes');
    if (en.options.length !== es.options.length || !Number.isInteger(correct) || correct < 0 || correct >= en.options.length) {
      throw new Error(name + ' has mismatched options or an invalid answer index');
    }
    return { ...en, minutes, correct, es };
  });
  if (lessons.reduce((sum, lesson) => sum + lesson.minutes, 0) !== hours * 60) {
    throw new Error(label + ' lesson minutes must equal its course hours × 60');
  }
  return {
    id, category, hours,
    title: nonempty(course.title, label + ' title'),
    titleEs: nonempty(course.titleEs, label + ' Spanish title'),
    lessons,
    language: 'English / Español',
    priceCents: hours * 100,
    demo: false,
    published: false,
    reviewed: false,
    salesPaused: true,
  };
}

async function run(args) {
  const checkOnly = args[0] === '--check';
  const paths = checkOnly ? args.slice(1) : args;
  if (!paths.length || paths.some(path => path.startsWith('--'))) {
    throw new Error('Usage: node scripts/import-drafts.mjs [--check] curriculum/drafts/course.json ...');
  }
  const catalog = JSON.parse(await readFile(new URL('../src/catalog.json', import.meta.url), 'utf8'));
  const drafts = await Promise.all(paths.map(async path => {
    let source;
    try {
      source = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(path + ' is not valid JSON');
      throw error;
    }
    return validateDraft(source, catalog, path);
  }));
  if (new Set(drafts.map(course => course.id)).size !== drafts.length) {
    throw new Error('The import batch contains duplicate course ids');
  }
  if (checkOnly) {
    console.log('Validated unpublished bilingual drafts:', drafts.map(course => course.id).join(', '));
    return;
  }

  // This script always targets PostgreSQL. A missing URL must never create a local shadow copy.
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to import drafts');
  const { createStorage } = await import('../storage.mjs');
  const dataFile = process.env.DATA_FILE || fileURLToPath(new URL('../data/db.json', import.meta.url));
  const storage = await createStorage(dataFile, null, 'db:import-drafts');
  const added = [];
  const unchanged = [];
  try {
    await storage.change(snapshot => {
      for (const draft of drafts) {
        if (!Object.hasOwn(snapshot.courses, draft.id)) {
          added.push(draft);
        } else if (isDeepStrictEqual(snapshot.courses[draft.id], draft)) {
          unchanged.push(draft.id);
        } else {
          throw new Error('Refusing to overwrite existing course ' + draft.id);
        }
      }
      for (const draft of added) snapshot.courses[draft.id] = draft;
      return added.length > 0;
    });
    console.log('Imported unpublished drafts:', added.map(course => course.id).join(', ') || 'none');
    console.log('Identical drafts already present:', unchanged.join(', ') || 'none');
  } finally {
    await storage.close();
  }
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error('Draft import failed:', error.message);
  process.exitCode = 1;
}
