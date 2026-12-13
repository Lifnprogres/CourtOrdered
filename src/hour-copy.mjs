export const listedHourExample = '1, 2, 4, 8, 12, 16, 20, 24, 32, 40, or 52';

export const hourCopy = {
  en: {
    pricing: 'Choose a listed course length, such as ' + listedHourExample + ' hours. Available lengths depend on the topic. The price is $1.00 per hour for the length you select. No subscriptions, hidden fees, or extra charge for the certificate.',
    details: 'Choose one of the listed lengths for this topic. Progress saves automatically so you can complete the course on your schedule. If your hour count is not listed, contact support before you pay.',
    unlisted: 'My hour count isn’t listed',
    range: 'Listed lengths, from 1 hour to 52 hours',
    faqPrice: 'All courses are $1.00 per hour for a listed course length. You pay for the length you select.',
    faqHours: 'Each topic offers set lengths, such as ' + listedHourExample + ' hours, not every number in between. If your hour count is not listed, use My hour count isn’t listed and send a support message before you pay.',
    step: 'Select the topic and one of the listed course lengths.',
  },
  es: {
    pricing: 'Elige una duración publicada, como ' + listedHourExample + ' horas. Las duraciones disponibles dependen del tema. El precio es $1.00 por hora de la duración que elijas. Sin suscripciones, cargos ocultos ni costo adicional por el certificado.',
    details: 'Elige una de las duraciones publicadas para este tema. El progreso se guarda automáticamente. Si la cantidad de horas que te pidieron no aparece, escribe a soporte antes de pagar.',
    unlisted: 'Mi cantidad de horas no aparece',
    range: 'Duraciones publicadas, de 1 a 52 horas',
    faqPrice: 'Todos los cursos cuestan $1.00 por hora para una duración publicada. Pagas la duración que eliges.',
    faqHours: 'Cada tema ofrece duraciones fijas, como ' + listedHourExample + ' horas, no todos los números intermedios. Si tu cantidad de horas no aparece, usa Mi cantidad de horas no aparece y envía un mensaje a soporte antes de pagar.',
    step: 'Selecciona el tema y una de las duraciones publicadas.',
  },
};

export function hourLocale(locale) {
  return locale === 'es' ? hourCopy.es : hourCopy.en;
}

export const customHourDraft = {
  subject: 'My required hour count is not listed',
  body: 'The hour count I need is not one of the listed course lengths.\n\nTopic:\n\nHours I was asked to complete:\n\n',
};
