export const zelleCopy = {
  en: {
    payee: 'Zelle payments go to Company Pro LLC (Develup Consulting LLC), the company that receives CourtOrdered.me payments. Your bank may show that name.',
    timing: 'Staff confirm Zelle payments manually after the deposit appears in the company bank account. Your course stays awaiting payment until that confirmation. Confirmation is not instant.',
    discount: 'The standard price is $1 per hour. Zelle payments include a 10% discount, which is $0.90 per hour.',
  },
  es: {
    payee: 'Los pagos de Zelle se envían a Company Pro LLC (Develup Consulting LLC), la empresa que recibe los pagos de CourtOrdered.me. Tu banco puede mostrar ese nombre.',
    timing: 'El equipo confirma los pagos de Zelle manualmente cuando el depósito aparece en la cuenta bancaria de la empresa. El curso permanece en espera de pago hasta esa confirmación. La confirmación no es inmediata.',
    discount: 'El precio estándar es $1 por hora. Los pagos con Zelle incluyen un descuento del 10%, es decir, $0.90 por hora.',
  },
};

export function zelleLocale(locale) {
  return locale === 'es' ? zelleCopy.es : zelleCopy.en;
}
