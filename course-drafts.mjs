import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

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

function questionFields(value, label) {
  const { question, options } = record(value, label);
  if (!Array.isArray(options) || options.length < 2) {
    throw new Error(label + ' needs at least two answer options');
  }
  const cleanOptions = options.map((option, index) => nonempty(option, label + ' option ' + (index + 1)));
  if (new Set(cleanOptions.map(option => option.toLowerCase())).size !== cleanOptions.length) {
    throw new Error(label + ' contains duplicate answer options');
  }
  return { question: nonempty(question, label + ' checkpoint question'), options: cleanOptions };
}

function languageFields(value, label) {
  const lesson = record(value, label);
  return {
    title: nonempty(lesson.title, label + ' title'),
    text: nonempty(lesson.text, label + ' reading'),
    narrationScript: nonempty(lesson.narrationScript, label + ' narration'),
    ...questionFields(lesson, label)
  };
}

export function validateHourlyQuiz(lesson, label) {
  const { quiz, es, minutes } = lesson;
  if (quiz === undefined && es?.quiz === undefined) return null;
  if (minutes !== 60 || !Array.isArray(quiz) || quiz.length < 3 || quiz.length > 5 ||
      !Array.isArray(es?.quiz) || es.quiz.length !== quiz.length) {
    throw new Error(label + ' requires 3–5 translated questions in each hourly quiz');
  }
  const spanish = [];
  const english = quiz.map((item, i) => {
    const questionLabel = label + ', quiz question ' + (i + 1);
    const en = questionFields(item, questionLabel);
    const translated = questionFields(es.quiz[i], questionLabel + ' (Spanish)');
    if (en.options.length !== translated.options.length || !Number.isInteger(item.correct) ||
        item.correct < 0 || item.correct >= en.options.length) {
      throw new Error(questionLabel + ' has mismatched options or an invalid answer index');
    }
    spanish.push(translated);
    return { ...en, correct: item.correct };
  });
  return { english, spanish };
}

export function validateDraft(value, catalog, label) {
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
    const quiz = validateHourlyQuiz(value, name);
    if (quiz) return { ...en, minutes, correct, quiz: quiz.english, es: { ...es, quiz: quiz.spanish } };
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

export function insertDrafts(courses, drafts) {
  if (new Set(drafts.map(course => course.id)).size !== drafts.length) {
    throw new Error('The import batch contains duplicate course ids');
  }
  const added = [];
  const unchanged = [];
  for (const draft of drafts) {
    if (!Object.hasOwn(courses, draft.id)) added.push(draft);
    else if (isDeepStrictEqual(courses[draft.id], draft)) unchanged.push(draft.id);
    else throw new Error('Refusing to overwrite existing course ' + draft.id);
  }
  for (const draft of added) courses[draft.id] = draft;
  return { added: added.map(course => course.id), unchanged };
}

export function planCourseRevisions(courses, revisions, catalog) {
  if (!Array.isArray(revisions) || revisions.length < 1 || revisions.length > 30) {
    throw new Error('Choose between 1 and 30 course revisions');
  }

  const seen = new Set();
  const changes = revisions.map((input, index) => {
    const label = 'Revision ' + (index + 1);
    const { originalCourseId, course } = record(input, label);
    if (typeof originalCourseId !== 'string' || !Object.hasOwn(courses, originalCourseId)) {
      throw new Error(label + ' must identify an existing course');
    }
    if (seen.has(originalCourseId)) throw new Error('Duplicate original course ' + originalCourseId);
    seen.add(originalCourseId);

    const original = courses[originalCourseId];
    const draft = validateDraft(course, catalog, label);
    if (original.id !== originalCourseId || original.demo || draft.category !== original.category ||
        draft.hours !== original.hours || draft.title !== original.title) {
      throw new Error(label + ' must match the existing educational course title, category and duration');
    }
    if (!draft.lessons.every(lesson => lesson.quiz)) {
      throw new Error(label + ' requires a bilingual quiz at the end of every hour');
    }

    return {
      original,
      revised: {
        ...original,
        titleEs: original.titleEs?.trim() ? original.titleEs : draft.titleEs,
        language: draft.language,
        lessons: draft.lessons.map((lesson, index) => {
          const oldLesson = original.lessons[index];
          return oldLesson?.id && oldLesson.title === lesson.title ? { ...lesson, id: oldLesson.id } : lesson;
        }),
      },
    };
  });
  const token = createHash('sha256').update(JSON.stringify(changes)).digest('hex');
  return { token, changes };
}
