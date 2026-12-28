import { isWithdrawnCourse } from './unsellable-courses.mjs';

function sellableLengths(topic) {
  return (topic?.courses || []).filter(course => (
    course && course.sellable === true && !course.demo && !course.planned && !isWithdrawnCourse(course.id)
    && Number.isFinite(course.hours) && course.hours > 0
  ));
}

function priceCents(course) {
  return Number.isInteger(course.priceCents) ? course.priceCents : course.hours * 100;
}

function dollarLabel(cents) {
  const amount = cents / 100;
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

function hourLabel(hours, locale) {
  if (locale === 'es') return `${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

export function courseLengthPrices(topic) {
  return sellableLengths(topic).map(course => ({
    hours: course.hours,
    priceCents: priceCents(course),
    price: (priceCents(course) / 100).toFixed(2),
  }));
}

export function courseFaqPairs(topic, locale = 'en') {
  const es = locale === 'es';
  const lengths = courseLengthPrices(topic);
  const examples = lengths.map(item => `${hourLabel(item.hours, locale)} = ${dollarLabel(item.priceCents)}`).join(', ');
  const pricing = es
    ? `El precio es $1 por hora según la duración que elijas${examples ? `: ${examples}` : ''}.`
    : `The price is $1 per hour for the selected course length${examples ? `: ${examples}` : ''}.`;
  return es
    ? [
      ['¿Cuánto cuesta este curso?', pricing],
      ['¿Cómo se imparte este curso?', 'En línea, a tu propio ritmo, en cualquier lugar y en cualquier momento, en inglés y español.'],
      ['¿Mi tribunal aceptará este curso?', 'La aceptación del tribunal varía según el tribunal y la jurisdicción. Confirma la elegibilidad del curso en línea y las horas requeridas con tu tribunal, oficial de libertad condicional o abogado antes de inscribirte.'],
      ['¿Cuál es la política de reembolso?', 'Después de completar el curso, si la autoridad que lo ordenó rechaza tu certificado, sube la carta de rechazo en tu portal de cliente dentro de 30 días de recibir el rechazo para un reembolso completo revisado por el equipo.'],
    ]
    : [
      ['How much does this course cost?', pricing],
      ['How is this course delivered?', 'Self-paced online, anywhere, anytime, in English and Spanish.'],
      ['Will my court accept this course?', 'Court acceptance varies by court and jurisdiction. Confirm online-course eligibility and required hours with your court, probation officer, or attorney before enrolling.'],
      ['What is the refund policy?', 'After completion, if the ordering authority rejects your certificate, upload the rejection letter in your client portal within 30 days of receiving the rejection for a staff-reviewed full refund.'],
    ];
}

export function courseFaqHeading(locale = 'en') {
  return locale === 'es' ? 'Preguntas sobre este curso' : 'Questions about this course';
}
