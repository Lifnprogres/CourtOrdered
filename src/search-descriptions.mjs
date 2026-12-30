// Search results cut descriptions off at about 160 characters. These are the short versions for
// the page head only. The full sentences stay on the pages, the guide cards and the article data.
// Every version keeps the court acceptance warning.
export const DESCRIPTION_LIMIT = 160;

function firstThatFits(options) {
  return options.find(text => text.length <= DESCRIPTION_LIMIT) || options.at(-1);
}

function lowerFirst(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export function topicSearchDescription(name, span, locale) {
  if (locale === 'es') {
    // The name comes last: "hurto en línea" would read as theft committed online.
    const lead = `Curso en línea a tu ritmo por $1 la hora: ${lowerFirst(name)}. Elige una duración publicada (${span} horas).`;
    return firstThatFits([
      `${lead} La aceptación varía: confirma con tu tribunal.`,
      `${lead} La aceptación varía.`,
      `Curso en línea por $1 la hora: ${lowerFirst(name)}. Elige una duración publicada (${span} horas). La aceptación varía.`,
    ]);
  }
  const lead = `Take a self-paced ${name} course online at $1 per hour. Choose a listed length (${span} hours).`;
  return firstThatFits([
    `${lead} Court acceptance varies: confirm with your court first.`,
    `${lead} Court acceptance varies.`,
  ]);
}

const guideNames = {
  'guide-anger': ['Anger Management', 'manejo de la ira'],
  'guide-theft': ['Theft & Shoplifting Awareness', 'concientización sobre el hurto'],
  'guide-conflict': ['Conflict Resolution', 'resolución de conflictos'],
  'guide-impulse': ['Impulse Control', 'control de impulsos'],
  'guide-victim': ['Victim Impact Awareness', 'el impacto en las víctimas'],
  'guide-life': ['Life Skills', 'habilidades para la vida'],
  'guide-stress': ['Stress Management', 'manejo del estrés'],
  'guide-communication': ['Effective Communication', 'comunicación eficaz'],
  'guide-cognitive': ['Cognitive Thinking & Decision Making', 'pensamiento y toma de decisiones'],
  'guide-emotional': ['Emotional Regulation', 'regulación emocional'],
  'guide-accountability': ['Accountability & Responsible Choices', 'responsabilidad personal y decisiones responsables'],
  'guide-bullying': ['Bullying & Cyberbullying Prevention', 'prevención del acoso y ciberacoso'],
  'guide-vandalism': ['Vandalism & Property Responsibility', 'vandalismo y cuidado de la propiedad'],
  'guide-gambling': ['Gambling Awareness', 'concientización sobre los juegos de azar'],
  'guide-social-media': ['Social Media & Digital Responsibility', 'redes sociales y responsabilidad digital'],
  'guide-truancy': ['Truancy & School Attendance', 'ausentismo y asistencia escolar'],
};

const fixed = {
  guides: [
    'Guides to help you confirm court requirements and choose a self-paced online class at $1 per hour. Court acceptance varies: confirm before you enroll.',
    'Guías para confirmar los requisitos del tribunal y elegir una clase en línea por $1 la hora. La aceptación varía: confirma antes de inscribirte.',
  ],
  faq: [
    'Answers about self-paced courses, lesson timing, pricing at $1 per hour, and refunds. Court acceptance varies — confirm with your court first.',
    'Respuestas sobre los cursos, el tiempo de las lecciones, el precio de $1 por hora y los reembolsos. La aceptación varía: confirma con tu tribunal.',
  ],
  about: [
    'CourtOrdered.me is a 100% veteran-owned independent education provider. Court acceptance varies — confirm with your court before you enroll.',
    'CourtOrdered.me es un proveedor educativo independiente, 100% propiedad de veteranos. La aceptación varía: confirma con tu tribunal.',
  ],
  partners: [
    'A printable kit for law offices, probation staff, and programs: courses, lengths, prices, and a fictional certificate example. Court acceptance varies.',
    'Material imprimible para oficinas legales y programas: cursos, duraciones, precios y un ejemplo ficticio de certificado. La aceptación varía.',
  ],
  'guide-confirm': [
    'Five questions to ask your court before an online class: is it allowed, which topic, how many hours, what proof, and what deadline. Acceptance varies.',
    'Cinco preguntas para tu tribunal antes de una clase en línea: si se permite, tema, horas, comprobante y fecha límite. La aceptación varía.',
  ],
};

export function pageSearchDescription(id, locale, full) {
  const at = locale === 'es' ? 1 : 0;
  if (fixed[id]) return fixed[id][at];
  // A guide whose own description already fits, or a new guide without a short name, keeps its own.
  if (full.length <= DESCRIPTION_LIMIT || !guideNames[id]) return full;
  const name = guideNames[id][at];
  return locale === 'es'
    ? firstThatFits([
      `Clase en línea por $1 la hora: ${name}. Haz coincidir las horas de tu orden y revisa certificados y reembolsos. La aceptación varía.`,
      `Clase en línea por $1 la hora: ${name}. Haz coincidir las horas de tu orden. La aceptación varía.`,
    ])
    : firstThatFits([
      `Match the hours on your order, study ${name} online at $1 per hour, and review certificates and refunds. Court acceptance varies.`,
      `Match the hours on your order and study ${name} online at $1 per hour. Court acceptance varies.`,
    ]);
}
