export const listedHourExample = '1, 2, 4, 8, 12, 16, 20, 24, 32, 40, or 52';

export const hourCopy = {
  en: {
    pricing: 'Choose a listed course length, such as ' + listedHourExample + ' hours. Available lengths depend on the topic. The price is $1.00 per hour for the length you select. No subscriptions, hidden fees, or extra charge for the certificate.',
    details: 'Choose one of the listed lengths for this topic. Progress saves automatically so you can complete the course on your schedule. If your hour count is not listed, contact support before you pay.',
    unlisted: 'My hour count isn’t listed',
    range: 'Listed lengths depend on the topic',
    faqPrice: 'All courses are $1.00 per hour for a listed course length. You pay for the length you select.',
    faqHours: 'Each topic offers set lengths, such as ' + listedHourExample + ' hours, not every number in between. If your hour count is not listed, use My hour count isn’t listed and send a support message before you pay.',
    step: 'Select the topic and one of the listed course lengths.',
  },
  es: {
    pricing: 'Elige una duración publicada, como ' + listedHourExample + ' horas. Las duraciones disponibles dependen del tema. El precio es $1.00 por hora de la duración que elijas. Sin suscripciones, cargos ocultos ni costo adicional por el certificado.',
    details: 'Elige una de las duraciones publicadas para este tema. El progreso se guarda automáticamente. Si la cantidad de horas que te pidieron no aparece, escribe a soporte antes de pagar.',
    unlisted: 'Mi cantidad de horas no aparece',
    range: 'Las duraciones publicadas dependen del tema',
    faqPrice: 'Todos los cursos cuestan $1.00 por hora para una duración publicada. Pagas la duración que eliges.',
    faqHours: 'Cada tema ofrece duraciones fijas, como ' + listedHourExample + ' horas, no todos los números intermedios. Si tu cantidad de horas no aparece, usa Mi cantidad de horas no aparece y envía un mensaje a soporte antes de pagar.',
    step: 'Selecciona el tema y una de las duraciones publicadas.',
  },
};

export function hourLocale(locale) {
  return locale === 'es' ? hourCopy.es : hourCopy.en;
}

export function sellableHourValues(courses = []) {
  return [...new Set(courses
    .filter(course => course?.sellable && !course.demo && Number.isInteger(course.hours) && course.hours > 0)
    .map(course => course.hours))].sort((left, right) => left - right);
}

export function hourListPhrase(hours, locale) {
  if (!hours.length) return locale === 'es' ? 'las duraciones publicadas de cada tema' : 'the lengths listed for each topic';
  const words = hours.map(hour => (
    locale === 'es' ? `${hour} ${hour === 1 ? 'hora' : 'horas'}` : `${hour} ${hour === 1 ? 'hour' : 'hours'}`
  ));
  if (words.length === 1) return words[0];
  return locale === 'es'
    ? `${words.slice(0, -1).join(', ')} o ${words.at(-1)}`
    : `${words.slice(0, -1).join(', ')}, or ${words.at(-1)}`;
}

export function listedRange(hours, locale) {
  if (!hours.length) return hourLocale(locale).range;
  const low = hours[0];
  const high = hours[hours.length - 1];
  if (low === high) {
    const label = `${low} ${low === 1 ? (locale === 'es' ? 'hora' : 'hour') : (locale === 'es' ? 'horas' : 'hours')}`;
    return locale === 'es' ? `Duración a la venta: ${label}` : `Listed length, ${label}`;
  }
  return locale === 'es'
    ? `Duraciones a la venta, de ${low} a ${high} horas`
    : `Listed lengths, from ${low} ${low === 1 ? 'hour' : 'hours'} to ${high} hours`;
}

export function livePricingCopy(hours, locale) {
  const base = hourLocale(locale);
  if (!hours.length) return base.pricing;
  const list = hourListPhrase(hours, locale);
  return locale === 'es'
    ? `Elige una duración publicada, como ${list}. Las duraciones disponibles dependen del tema. El precio es $1.00 por hora de la duración que elijas. Sin suscripciones, cargos ocultos ni costo adicional por el certificado.`
    : `Choose a listed course length, such as ${list}. Available lengths depend on the topic. The price is $1.00 per hour for the length you select. No subscriptions, hidden fees, or extra charge for the certificate.`;
}

export function liveHoursAnswer(hours, locale) {
  const list = hourListPhrase(hours, locale);
  return locale === 'es'
    ? `Cada tema ofrece duraciones fijas, como ${list}, no todos los números intermedios. Si tu cantidad de horas no aparece, usa Mi cantidad de horas no aparece y envía un mensaje a soporte antes de pagar.`
    : `Each topic offers set lengths, such as ${list}, not every number in between. If your hour count is not listed, use My hour count isn’t listed and send a support message before you pay.`;
}

export function livePriceAnswer(locale, zelleCheckout) {
  const discount = zelleCheckout
    ? (locale === 'es'
      ? ' Zelle, cuando se ofrece, incluye un descuento del 10%, es decir, $0.90 por hora.'
      : ' Zelle, when offered, includes a 10% discount, which is $0.90 per hour.')
    : '';
  return locale === 'es'
    ? `Todos cuestan $1.00 por hora para una duración publicada. Pagas la duración que eliges.${discount}`
    : `All courses are $1.00 per hour for a listed course length. You pay for the length you select.${discount}`;
}

export const customHourDraft = {
  subject: 'My required hour count is not listed',
  body: 'The hour count I need is not one of the listed course lengths.\n\nTopic:\n\nHours I was asked to complete:\n\n',
};
