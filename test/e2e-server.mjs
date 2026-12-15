import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { e2eServerEnv } from './e2e-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-e2e-'));
const dataFile = path.join(dir, 'db.json');
const salt = crypto.randomBytes(16).toString('hex');
const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
const lesson = { title: 'Pause and plan', text: 'Read this lesson before the checkpoint.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
const angerTitleEs = 'Manejo de la ira: reconocer, hacer una pausa y planear';
const uuid = '11111111-1111-4111-8111-111111111111';

function user(id, name, email, admin = false) {
  return { id, name, email, salt, password, admin };
}

fs.writeFileSync(dataFile, JSON.stringify({
  users: {
    learner: user('learner', 'Ada Learner', 'learner@example.com'),
    admin: user('admin', 'Ari Admin', 'admin@example.com', true),
    'state-buyer': user('state-buyer', 'Sam Buyer', 'state-buyer@example.com'),
    'state-texas': { ...user('state-texas', 'Tess Texas', 'state-texas@example.com'), courtOrderState: 'TX', courtOrderCounty: 'Travis' },
  },
  sessions: {},
  courses: {
    'anger-4': {
      id: 'anger-4', title: 'Anger Management', titleEs: angerTitleEs, hours: 4,
      category: 'Anger Management', description: 'Practical skills for recognizing triggers.',
      published: true, reviewed: true, demo: false, priceCents: 400,
      lessons: Array.from({ length: 4 }, () => lesson),
    },
    'anger-8': {
      id: 'anger-8', title: 'Anger Management', titleEs: angerTitleEs, hours: 8,
      category: 'Anger Management', description: 'A longer practical skills course.',
      published: true, reviewed: true, demo: false, priceCents: 800,
      lessons: Array.from({ length: 8 }, () => lesson),
    },
    'course-dui-awareness-4h': {
      id: 'course-dui-awareness-4h', title: 'DUI/DWI Awareness: Preventing Impaired Driving',
      hours: 4, category: 'DUI/DWI Awareness (Education Only)', description: 'Educational course.',
      published: true, reviewed: true, demo: false, priceCents: 400,
      lessons: [lesson],
    },
    [uuid]: {
      id: uuid, title: 'UUID test course', hours: 1, category: 'Anger Management',
      published: true, reviewed: true, demo: false, priceCents: 100, lessons: [lesson],
    },
    'course-4e659669-1111-4111-8111-111111111111': {
      id: 'course-4e659669-1111-4111-8111-111111111111', title: 'Hidden UUID test A', hours: 1,
      category: 'Anger Management', published: true, reviewed: true, demo: false, priceCents: 100, lessons: [lesson],
    },
    'course-6db8a82d-2222-4222-8222-222222222222': {
      id: 'course-6db8a82d-2222-4222-8222-222222222222', title: 'Hidden UUID test B', hours: 1,
      category: 'Anger Management', published: true, reviewed: true, demo: false, priceCents: 100, lessons: [lesson],
    },
    'course-967ee702-3333-4333-8333-333333333333': {
      id: 'course-967ee702-3333-4333-8333-333333333333', title: 'Hidden UUID test C', hours: 1,
      category: 'Anger Management', published: true, reviewed: true, demo: false, priceCents: 100, lessons: [lesson],
    },
  },
  orders: {
    'order-live': {
      id: 'order-live', user: 'learner', paid: true, method: 'stripe', amount: 400,
      index: 0, elapsed: 0, last: 0,
      course: { id: 'anger-4', title: 'Anger Management', titleEs: angerTitleEs, hours: 4, demo: false, category: 'Anger Management', lessons: [lesson] },
    },
    'order-audio': {
      id: 'order-audio', user: 'learner', paid: true, method: 'stripe', amount: 400,
      index: 0, elapsed: 0, last: 0,
      course: {
        id: 'anger-4', title: 'Anger Management', hours: 4, demo: false, category: 'Anger Management',
        lessons: [{ ...lesson, narration: { female: 'silent.mp3' } }],
      },
    },
    'order-refund': {
      id: 'order-refund', user: 'learner', paid: true, method: 'stripe', amount: 400,
      index: 1, elapsed: 0,
      course: { id: 'anger-4', title: 'Anger Management', hours: 4, demo: false, category: 'Anger Management', lessons: [lesson] },
      cert: { id: 'cert-refund', name: 'Ada Learner', title: 'Anger Management', hours: 4, demo: false, date: '2026-12-01' },
    },
    'pending-zelle': {
      id: 'pending-zelle', user: 'learner', paid: false, method: 'zelle', amount: 360,
      index: 0, elapsed: 0, paymentEmail: 'learner@example.com',
      course: { id: 'anger-legacy', title: 'Anger Management', hours: 4, demo: false, category: 'Anger Management', lessons: [lesson] },
    },
    'state-pending': {
      id: 'state-pending', user: 'state-buyer', paid: false, method: 'zelle', amount: 400,
      index: 0, elapsed: 0, paymentCode: 'OPEN1', paymentEmail: 'state-buyer@example.com',
      courtOrderState: 'CA',
      course: { id: 'anger-8', title: 'Anger Management', titleEs: angerTitleEs, hours: 8, demo: false, category: 'Anger Management', lessons: [lesson] },
    },
    'state-cancelled': {
      id: 'state-cancelled', user: 'state-buyer', paid: false, method: 'zelle', amount: 360,
      index: 0, elapsed: 0, paymentCode: 'ORDER9', paymentEmail: 'state-buyer@example.com',
      courtOrderState: 'TX', status: 'cancelled', cancelReason: 'course_state_blocked',
      course: { id: 'anger-4', title: 'Anger Management', titleEs: angerTitleEs, hours: 4, demo: false, category: 'Anger Management', lessons: [lesson] },
    },
  },
  supportThreads: {},
}));

const child = spawn(process.execPath, ['server.mjs'], {
  cwd: root,
  env: e2eServerEnv(process.env, { DATA_FILE: dataFile }),
  stdio: 'inherit',
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', code => process.exit(code ?? 0));
