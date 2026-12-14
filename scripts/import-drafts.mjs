import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { validateDraft, insertDrafts } from '../course-drafts.mjs';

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
  let result;
  try {
    await storage.change(async snapshot => {
      if (await storage.coursesExternal()) {
        result = await storage.importCourseDrafts(drafts);
        return false;
      }
      result = insertDrafts(snapshot.courses, drafts);
      return result.added.length > 0;
    });
    console.log('Imported unpublished drafts:', result.added.join(', ') || 'none');
    console.log('Identical drafts already present:', result.unchanged.join(', ') || 'none');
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
