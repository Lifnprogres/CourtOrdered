import { liveHoursAnswer, livePriceAnswer, sellableHourValues } from './hour-copy.mjs';

export const faqEn = [
  ['Will my court accept this certificate?', 'It depends on your specific court or probation officer. Some accept online self-paced courses; others do not. Contact them before enrolling. If they reject the certificate, you can apply for a full refund through your account.'],
  ['How do you track hours?', 'Each lesson has a required timer kept on our servers. Time counts while that lesson page is open. It pauses when the screen is off or the page is hidden, unless recorded audio is still playing. There is no daily hour limit.'],
  ['Can I do the course on my phone?', 'Yes. Courses work on phones, tablets, and computers. Switch devices and pick up where you left off.'],
  ['Is there a free trial?', 'Yes. Try a short demonstration lesson with no account required. The trial provides no court credit or certificate.'],
  ['What if I need a different number of hours?', 'Each topic offers set lengths, such as 1, 2, 4, 8, 12, 16, 20, 24, 32, 40, or 52 hours, not every number in between. If your hour count is not listed, use My hour count isn’t listed and send a support message before you pay.'],
  ['How does verification work?', 'Every certificate includes a unique code. Enter it on our verification page to confirm the course, hours completed, and completion date.'],
  ['What is your refund policy?', 'If the authority that ordered the course rejects your certificate, log into your account after the course is complete and click Apply for Refund. Upload the rejection letter. We will review your request; approved requests receive a full refund of the amount paid. Submit within 30 days of receiving the rejection.'],
  ['Do you offer live classes or counseling?', 'No. All courses are self-paced educational content only.'],
  ['How much do courses cost?', 'All courses are $1.00 per hour for a listed course length. You pay for the length you select.'],
];

export const faqEs = [
  ['¿Mi tribunal aceptará este certificado?', 'Depende de tu tribunal u oficial de libertad condicional. Algunos aceptan cursos en línea a tu ritmo; otros no. Pregunta antes de inscribirte. Si lo rechazan, puedes solicitar un reembolso total desde tu cuenta.'],
  ['¿Cómo registran las horas?', 'Cada lección tiene un temporizador obligatorio en nuestros servidores. El tiempo cuenta mientras la página de esa lección está abierta. Se pausa cuando la pantalla está apagada o la página está oculta, salvo que el audio grabado siga reproduciéndose. No hay un límite diario de horas.'],
  ['¿Puedo hacer el curso en mi teléfono?', 'Sí. Los cursos funcionan en teléfonos, tabletas y computadoras. Cambia de dispositivo y continúa donde quedaste.'],
  ['¿Hay una prueba gratis?', 'Sí. Prueba una lección breve sin crear una cuenta. La prueba no otorga crédito judicial ni certificado.'],
  ['¿Qué pasa si necesito otra cantidad de horas?', 'Cada tema ofrece duraciones fijas, como 1, 2, 4, 8, 12, 16, 20, 24, 32, 40 o 52 horas, no todos los números intermedios. Si tu cantidad de horas no aparece, usa Mi cantidad de horas no aparece y envía un mensaje a soporte antes de pagar.'],
  ['¿Cómo funciona la verificación?', 'Cada certificado incluye un código único. Ingrésalo en la página de verificación para confirmar el curso, las horas y la fecha de finalización.'],
  ['¿Cuál es la política de reembolso?', 'Si la autoridad que ordenó el curso rechaza tu certificado, inicia sesión después de completar el curso y haz clic en Solicitar un reembolso. Adjunta la carta de rechazo. Revisaremos la solicitud; si se aprueba, reembolsaremos el monto total pagado. Envíala dentro de los 30 días posteriores al rechazo.'],
  ['¿Ofrecen clases en vivo o terapia?', 'No. Todos los cursos son contenido educativo a tu propio ritmo.'],
  ['¿Cuánto cuestan los cursos?', 'Todos cuestan $1.00 por hora para una duración publicada. Pagas la duración que eliges.'],
];

export function sellableZelleCheckout(catalog = []) {
  return catalog.some(course => course?.sellable === true && !course.demo && course.zelleEnabled === true);
}

export function faqFor(locale, catalog = []) {
  const language = locale === 'es' ? 'es' : 'en';
  const pairs = language === 'es' ? faqEs : faqEn;
  const hours = sellableHourValues(catalog);
  const zelleCheckout = sellableZelleCheckout(catalog);
  return pairs.map(([question, answer]) => {
    if (/different number of hours|otra cantidad de horas/.test(question)) return [question, liveHoursAnswer(hours, language)];
    if (/How much do courses cost|Cuánto cuestan/.test(question)) return [question, livePriceAnswer(language, zelleCheckout)];
    return [question, answer];
  });
}
