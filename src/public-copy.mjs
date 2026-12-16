import { policyCopy } from './policy-copy.mjs';

export const acceptanceEn = 'Court acceptance varies. Confirm with your court, probation officer, or supervising authority before enrolling.';
export const acceptanceEs = 'La aceptación varía. Confirma con tu tribunal, oficial de libertad condicional o autoridad supervisora antes de inscribirte.';

function termsRefund(locale) {
  const paragraph = policyCopy.terms[locale].paragraphs.find(item => /30/.test(item) && /full amount paid|monto total pagado/i.test(item));
  if (!paragraph) throw new Error('Terms refund paragraph is missing');
  return paragraph;
}

export const refundParagraphEn = termsRefund('en');
export const refundParagraphEs = termsRefund('es');

export const refundExactEn = 'Submit the request within 30 days of receiving the rejection. Staff review the request. Approved requests are refunded the full amount paid through the original payment method. Sending a request does not itself move money. Court acceptance is not guaranteed.';

export const refundSummaryEn = 'Court acceptance is not guaranteed. If the authority that ordered the course rejects your certificate after you complete the course, you can request a refund of the full amount paid by uploading the rejection letter in your client portal within 30 days of receiving the rejection. Staff review the request. Approved requests are refunded the full amount paid.';

export const refundSummaryEs = 'La aceptación del tribunal no está garantizada. Si la autoridad que ordenó el curso rechaza tu certificado después de completar el curso, puedes solicitar el reembolso del monto total pagado subiendo la carta de rechazo en tu portal de cliente dentro de los 30 días posteriores al rechazo. El equipo revisa la solicitud. Si se aprueba, reembolsamos el monto total pagado.';

export const heroRefundSummaryEn = 'Court acceptance varies—confirm with your court or supervising authority before enrolling. If the authority that ordered the course rejects your certificate after completion, you can request a refund of the full amount paid under our refund policy.';

export const heroRefundSummaryEs = 'La aceptación del tribunal varía. Confirma con tu tribunal o autoridad supervisora antes de inscribirte. Si la autoridad que ordenó el curso rechaza tu certificado después de completarlo, puedes solicitar el reembolso del monto total pagado según nuestra política de reembolsos.';

export const refundBulletEn = 'Refund of the full amount paid only if the authority that ordered the course rejects the certificate after completion, with the rejection letter uploaded in the client portal within 30 days. Staff review each request. Court acceptance is not guaranteed.';

export const refundBulletEs = 'Reembolso del monto total pagado solo si la autoridad que ordenó el curso rechaza el certificado después de completarlo, con la carta de rechazo subida en el portal de cliente dentro de 30 días. El equipo revisa cada solicitud. La aceptación del tribunal no está garantizada.';

export const aboutEn = [
  'CourtOrdered.me is 100% veteran-owned and offers self-paced online courses at $1 per hour in English and Spanish.',
  'CourtOrdered.me employs people who have been through the legal system.',
  'CourtOrdered.me donates a portion of profits to legal defense funds.',
  'CourtOrdered.me is an independent provider not affiliated with any court system.',
  acceptanceEn,
];

export const aboutEs = [
  'CourtOrdered.me es 100% propiedad de veteranos y ofrece cursos en línea a tu propio ritmo por $1 la hora, en español e inglés.',
  'CourtOrdered.me emplea a personas que han pasado por el sistema legal.',
  'CourtOrdered.me dona una parte de las ganancias a fondos de defensa legal.',
  'CourtOrdered.me es un proveedor independiente y no está afiliado a ningún sistema judicial.',
  acceptanceEs,
];
