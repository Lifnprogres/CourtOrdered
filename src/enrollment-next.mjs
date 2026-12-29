// Visible next steps for prospective students on the FAQ and sellable course pages.
// Links stay on public pages for courses that are currently sold. Held courses are not linked.

export function enrollmentNextSteps(locale = 'en', { includeCourses = false } = {}) {
  const es = locale === 'es';
  const links = [];
  if (includeCourses) {
    links.push({
      href: es ? '/es/cursos/' : '/courses/',
      label: es ? 'Ver los cursos disponibles ahora' : 'See courses available now',
    });
  }
  links.push(
    {
      href: es ? '/es/guias/como-confirmar-aceptacion-del-tribunal/' : '/guides/how-to-confirm-court-acceptance/',
      label: es ? 'Cómo confirmar la aceptación del tribunal' : 'How to confirm court acceptance',
    },
    {
      href: es ? '/es/verificar/' : '/verify/',
      label: es ? 'Verificar un certificado' : 'Verify a certificate',
    },
    {
      href: es ? '/es/reembolsos/' : '/refunds/',
      label: es ? 'Política de reembolso' : 'Refund policy',
    },
  );
  return {
    heading: es ? 'Siguientes pasos antes de inscribirte' : 'Next steps before you enroll',
    intro: es
      ? 'La aceptación del tribunal no está garantizada. Confirma el tema y las horas con tu tribunal, oficial de libertad condicional o autoridad supervisora antes de pagar.'
      : 'Court acceptance is not guaranteed. Confirm the topic and hours with your court, probation officer, or supervising authority before you pay.',
    refund: es
      ? 'Si la autoridad que ordenó el curso rechaza tu certificado después de completarlo, sube la carta de rechazo en tu portal de cliente dentro de los 30 días posteriores al rechazo. El equipo revisa la solicitud.'
      : 'If the authority that ordered the course rejects your certificate after you complete the course, upload the rejection letter in your client portal within 30 days of receiving the rejection. Staff review the request.',
    links,
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function enrollmentNextStepsHtml(locale = 'en', options = {}) {
  const copy = enrollmentNextSteps(locale, options);
  const items = copy.links
    .map(item => `<li><a href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a></li>`)
    .join('');
  return `<section class="enrollment-next"><h2>${escapeHtml(copy.heading)}</h2><p>${escapeHtml(copy.intro)}</p><ul>${items}</ul><p>${escapeHtml(copy.refund)}</p></section>`;
}
