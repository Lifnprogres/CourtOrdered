import { hourLocale, listedRange, liveHoursAnswer, livePriceAnswer, livePricingCopy, sellableHourValues } from '../../hour-copy.mjs';
import { zelleLocale } from '../../zelle-copy.mjs';
import React from 'react';

const faqEn = [
  ['Will my court accept this certificate?', 'It depends on your specific court or probation officer. Some accept online self-paced courses; others do not. Contact them before enrolling. If they reject the certificate, you can apply for a full refund through your account.'],
  ['How do you track hours?', 'Each lesson has a required timer kept on our servers. Time counts while that lesson page is open. It pauses when the screen is off or the page is hidden, unless recorded audio is still playing. There is no daily hour limit.'],
  ['Can I do the course on my phone?', 'Yes. Courses work on phones, tablets, and computers. Switch devices and pick up where you left off.'],
  ['Is there a free trial?', 'Yes. Try a short demonstration lesson with no account required. The trial provides no court credit or certificate.'],
  ['What if I need a different number of hours?', 'Each topic offers set lengths, such as 1, 2, 4, 8, 12, 16, 20, 24, 32, 40, or 52 hours, not every number in between. If your hour count is not listed, use My hour count isn’t listed and send a support message before you pay.'],
  ['How does verification work?', 'Every certificate includes a unique code. Enter it on our verification page to confirm the course, hours completed, and completion date.'],
  ['What is your refund policy?', 'If the authority that ordered the course rejects your certificate, log into your account after the course is complete and click Apply for Refund. Upload the rejection letter. We will review your request; approved requests receive a full refund of the course price. Submit within 30 days of receiving the rejection.'],
  ['Do you offer live classes or counseling?', 'No. All courses are self-paced educational content only.'],
  ['How much do courses cost?', 'All courses are $1.00 per hour for a listed course length. You pay for the length you select. Zelle payments include a 10% discount, which is $0.90 per hour.'],
];

const faqEs = [
  ['¿Mi tribunal aceptará este certificado?', 'Depende de tu tribunal u oficial de libertad condicional. Algunos aceptan cursos en línea a tu ritmo; otros no. Pregunta antes de inscribirte. Si lo rechazan, puedes solicitar un reembolso total desde tu cuenta.'],
  ['¿Cómo registran las horas?', 'Cada lección tiene un temporizador obligatorio en nuestros servidores. El tiempo cuenta mientras la página de esa lección está abierta. Se pausa cuando la pantalla está apagada o la página está oculta, salvo que el audio grabado siga reproduciéndose. No hay un límite diario de horas.'],
  ['¿Puedo hacer el curso en mi teléfono?', 'Sí. Los cursos funcionan en teléfonos, tabletas y computadoras. Cambia de dispositivo y continúa donde quedaste.'],
  ['¿Hay una prueba gratis?', 'Sí. Prueba una lección breve sin crear una cuenta. La prueba no otorga crédito judicial ni certificado.'],
  ['¿Qué pasa si necesito otra cantidad de horas?', 'Cada tema ofrece duraciones fijas, como 1, 2, 4, 8, 12, 16, 20, 24, 32, 40 o 52 horas, no todos los números intermedios. Si tu cantidad de horas no aparece, usa Mi cantidad de horas no aparece y envía un mensaje a soporte antes de pagar.'],
  ['¿Cómo funciona la verificación?', 'Cada certificado incluye un código único. Ingrésalo en la página de verificación para confirmar el curso, las horas y la fecha de finalización.'],
  ['¿Cuál es la política de reembolso?', 'Si la autoridad que ordenó el curso rechaza tu certificado, inicia sesión después de completar el curso y haz clic en Solicitar un reembolso. Adjunta la carta de rechazo. Revisaremos la solicitud; si se aprueba, reembolsaremos el precio total. Envíala dentro de los 30 días posteriores al rechazo.'],
  ['¿Ofrecen clases en vivo o terapia?', 'No. Todos los cursos son contenido educativo a tu propio ritmo.'],
  ['¿Cuánto cuestan los cursos?', 'Todos cuestan $1.00 por hora para una duración publicada. Pagas la duración que eliges. Los pagos con Zelle incluyen un descuento del 10%, es decir, $0.90 por hora.'],
];

export default function StorefrontSections({ locale = 'en', catalog = [], onOpenPortal, onApplyForHelp, onRequestCustomHours }) {
  const es = locale === 'es';
  const forSale = sellableHourValues(catalog);
  const angerExampleHours = sellableHourValues(catalog.filter(course => course.category === 'Anger Management'));
  const zelleCheckout = catalog.some(course => course.zelleEnabled);
  const faqs = (es ? faqEs : faqEn).map(([question, answer]) => {
    if (/different number of hours|otra cantidad de horas/.test(question)) return [question, liveHoursAnswer(forSale, locale)];
    if (/How much do courses cost|Cuánto cuestan/.test(question)) return [question, livePriceAnswer(locale, zelleCheckout)];
    return [question, answer];
  });
  const hours = hourLocale(locale);
  const zelle = zelleLocale(locale);
  return <>
    <section className="section-block" id="how-it-works">
      <div className="container">
        <div className="section-header"><div><h2 className="section-title">{es ? 'Cómo funciona' : 'How it works'}</h2><p className="section-subtitle">{es ? 'Un proceso claro desde la inscripción hasta tu certificado.' : 'A clear process from enrollment through your certificate.'}</p></div></div>
        <div className="store-info-grid">
          {(es ? [
            ['1', 'Elige el curso y las horas', 'Selecciona el tema y una de las duraciones publicadas.'],
            ['2', 'Comienza de inmediato', 'Empieza después del pago o prueba primero la lección de demostración gratis.'],
            ['3', 'Completa las lecciones a tu ritmo', 'Cada lección tiene un temporizador obligatorio. Lee o escucha, pausa y continúa cuando quieras; el progreso se guarda automáticamente.'],
            ['4', 'Responde breves preguntas', 'Las preguntas confirman tu participación. Puedes volver a intentarlo.'],
            ['5', 'Descarga tu certificado', 'Al completar las horas, obtén un certificado con código único que cualquiera puede verificar. Puedes reimprimirlo desde tu cuenta.'],
          ] : [
            ['1', 'Choose your course and hours', 'Select the topic and one of the listed course lengths.'],
            ['2', 'Start immediately', 'Begin after payment, or try the free demonstration lesson first.'],
            ['3', 'Complete lessons at your own pace', 'Each lesson has a required timer. Read or listen, pause and resume anytime, and your progress saves automatically.'],
            ['4', 'Pass short knowledge checks', 'Brief questions confirm engagement with the material. You can retry if needed.'],
            ['5', 'Download your certificate', 'After completing the required hours, get a certificate with a unique verification code. Anyone can verify it on our public page. Reprint it anytime from your account.'],
          ]).map(([n, title, body]) => <article className="store-info-card" key={n}><span className="store-info-number">{n}</span><h3>{title}</h3><p>{body}</p></article>)}
        </div>
      </div>
    </section>

    <section className="section-block compact" id="pricing">
      <div className="container">
        <div className="section-header"><div><h2 className="section-title">{es ? 'Precios claros y sencillos' : 'Simple, transparent pricing'}</h2><p className="section-subtitle">{es ? 'Todos los cursos cuestan $1.00 por hora.' : 'All courses are $1.00 per hour.'}</p></div></div>
        <div className="store-info-panel">
          <p>{livePricingCopy(forSale, locale)}</p>
          {zelleCheckout && <p>{zelle.discount}</p>}
          <button type="button" className="link-action" onClick={onRequestCustomHours}>{hours.unlisted}</button>
          <div className="store-price-examples">{(es ? [['8 horas', '$8'], ['16 horas', '$16'], ['24 horas', '$24'], ['40 horas', '$40']] : [['8-hour course', '$8'], ['16-hour course', '$16'], ['24-hour course', '$24'], ['40-hour course', '$40']]).map(([hours, amount]) => <div className="store-price-example" key={amount}><strong>{amount}</strong><span>{hours}</span></div>)}</div>
          <p>{es ? 'El precio final se calcula automáticamente al seleccionar el curso y las horas requeridas. Incluye acceso al material, seguimiento del progreso y certificado descargable con código de verificación. Si rechazan el certificado, puedes solicitar un reembolso total desde tu cuenta.' : 'The final price is calculated automatically when you select your course and required hours. Prices include access to the material, progress tracking, and a downloadable certificate with verification code. If your court rejects the certificate, you can request a full refund directly from your account.'}</p>
        </div>
      </div>
    </section>

    <section className="section-block" id="court-acceptance">
      <div className="container">
        <div className="store-acceptance-panel">
          <div><span className="hero-eyebrow">{es ? 'Antes de inscribirte' : 'Before you enroll'}</span><h2 className="section-title">{es ? 'Importante: confirma la aceptación' : 'Important: confirm acceptance'}</h2></div>
          <div>
            <p>{es ? 'La aceptación del tribunal no es automática. Somos un proveedor educativo independiente. Tu tribunal, oficial de libertad condicional o autoridad supervisora decide qué aceptará.' : 'Court acceptance is not automatic. We are an independent education provider. Your court, probation officer, or supervising authority decides what they will accept.'}</p>
            <p><strong>{es ? 'Qué hacer antes de pagar:' : 'What to do before paying:'}</strong></p>
            <ol>{(es ? ['Comunícate con tu tribunal, oficial o administrador de tu caso.', 'Pregunta si aceptan cursos en línea y a tu propio ritmo de proveedores independientes.', 'Confirma las horas y el tipo de curso requerido.', 'Si es posible, pide la respuesta por escrito; un correo electrónico sirve.'] : ['Contact your court, probation officer, or case manager.', 'Ask whether they accept online, self-paced courses from independent providers.', 'Confirm the hours and course type required.', 'Get the answer in writing if possible (email is fine).']).map(item => <li key={item}>{item}</li>)}</ol>
            <p>{es ? <>Si rechazan tu certificado, inicia sesión, haz clic en <strong>Solicitar un reembolso</strong> y adjunta la carta de rechazo. Revisaremos la solicitud y, si se aprueba, reembolsaremos el precio total. Envíala dentro de los 30 días posteriores al rechazo.</> : <>If your certificate is rejected, log into your account, click <strong>Apply for Refund</strong>, and upload the rejection letter. We will review it and issue a full refund of the course price if approved. Submit your request within 30 days of receiving the rejection.</>}</p>
            <p>{es ? 'No afirmamos tener aprobación judicial en todas las jurisdicciones. Ofrecemos contenido educativo estructurado y certificados verificables para cumplir el requisito si tu tribunal acepta este formato.' : 'We do not claim to be court-approved in every jurisdiction. We provide structured educational content and verifiable certificates so you can meet the requirement if your court accepts this format.'}</p>
            <button className="btn-secondary" onClick={() => onOpenPortal?.('classes')}>{es ? 'Ir a mi cuenta' : 'Go to my account'}</button>
          </div>
        </div>
      </div>
    </section>

    <section className="section-block compact" id="course-example">
      <div className="container">
        <div className="section-header"><div><h2 className="section-title">{es ? 'Detalles claros del curso' : 'Clear course details'}</h2><p className="section-subtitle">{es ? 'Ejemplo: Manejo de la ira' : 'Example: Anger Management'}</p></div></div>
        <article className="store-info-panel">
          <h3>{es ? 'Manejo de la ira' : 'Anger Management'}</h3>
          <p className="store-course-meta">{listedRange(angerExampleHours, locale)} · {es ? 'A tu ritmo · Lee o escucha · $1 por hora' : 'Self-paced · Read or listen · $1 per hour'}</p>
          <p>{es ? 'Este curso cubre habilidades prácticas para reconocer desencadenantes, manejar respuestas emocionales y comunicarse mejor bajo presión. Las lecciones incluyen lecturas o audios breves, participación cronometrada y preguntas de conocimiento.' : 'This course covers practical skills for recognizing triggers, managing emotional responses, and communicating more effectively under stress. Lessons include short readings or audio, timed engagement, and brief knowledge checks.'}</p>
          <p>{hours.details}</p>
          <ul className="course-includes">{(es ? ['Certificado descargable con código de verificación', 'Opción de reimprimirlo cuando quieras', 'Solicitud de reembolso si rechazan un curso completado; el equipo la revisa'] : ['Downloadable certificate with verification code', 'Ability to reprint the certificate anytime', 'Refund request if a completed course is rejected, reviewed by staff']).map(item => <li key={item}>{item}</li>)}</ul>
        </article>
      </div>
    </section>

    <section className="section-block" id="faq">
      <div className="container">
        <div className="section-header"><div><h2 className="section-title">{es ? 'Preguntas frecuentes' : 'Frequently Asked Questions'}</h2></div></div>
        <div className="store-info-panel store-faq">{faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
      </div>
    </section>

    <section className="section-block compact" id="about">
      <div className="container">
        <div className="section-header"><div><h2 className="section-title">{es ? 'Acerca de CourtOrdered.me' : 'About CourtOrdered.me'}</h2></div></div>
        <div className="store-info-panel">
          <p>{es ? <>Somos una empresa <strong>100% propiedad de veteranos</strong> que ofrece cursos en línea a tu ritmo, comúnmente requeridos por tribunales y departamentos de libertad condicional. Queremos que sea fácil y asequible completar las horas desde cualquier dispositivo, en tu horario, con un certificado verificable de forma independiente.</> : <>We are a <strong>100% veteran-owned company</strong> providing self-paced online courses commonly required by courts and probation departments. Our goal is to make it easy and affordable to complete required hours from any device, on your schedule, with a certificate that can be independently verified.</>}</p>
          <p>{es ? 'Nos enorgullece emplear a personas que han pasado por el sistema legal. ¿Quién puede entender mejor el estrés de los requisitos judiciales que quienes lo han vivido?' : 'We’re proud to employ people who have been through the legal system themselves. Who better to understand the stress of court requirements than people who have lived it?'}</p>
          <p>{es ? 'Donamos una parte de nuestras ganancias a fondos de defensa legal que ayudan a personas que no pueden pagar representación.' : 'We donate a portion of all profits to legal defense funds that help people who can’t afford representation.'}</p>
          <p>{es ? 'Somos un proveedor educativo independiente y no estamos afiliados a ningún sistema judicial. La aceptación varía según la jurisdicción; confirma con tu autoridad supervisora antes de inscribirte. Si rechazan tu certificado, puedes solicitar un reembolso total desde tu cuenta. Inicia sesión, haz clic en Solicitar un reembolso y adjunta la carta de rechazo; revisaremos la solicitud.' : 'We are an independent education provider and are not affiliated with any court system. Court acceptance varies by jurisdiction, so confirm with your supervising authority before enrolling. If a certificate is rejected, you can request a full course-price refund from your account. Sign in, click Apply for Refund, and upload the rejection letter; we will review your request.'}</p>
          <p>{es ? <>¿Preguntas? Escribe a <a href="mailto:support@courtordered.me">support@courtordered.me</a>.</> : <>Questions? Email <a href="mailto:support@courtordered.me">support@courtordered.me</a>.</>}</p>
        </div>
      </div>
    </section>

    <section className="section-block" id="course-assistance">
      <div className="container">
        <div className="store-help-panel">
          <div><span className="hero-eyebrow">{es ? 'Apoyo comunitario' : 'Community outreach'}</span><h2 className="section-title">{es ? '¿Necesitas ayuda para pagar tu curso?' : 'Need help covering your course?'}</h2></div>
          <div>
            <p>{es ? 'Reservamos parte de nuestras ganancias para ayudar a personas que tienen dificultades para pagar cursos judiciales requeridos. Si enfrentas dificultades económicas y tienes un requisito vigente del tribunal o de libertad condicional, puedes solicitar ayuda.' : 'We set aside a portion of our profits to help people who are struggling to pay for required court-ordered courses. If you are facing financial hardship and have a current court or probation requirement, you can apply for assistance.'}</p>
            <ul>{(es ? ['Cuéntanos tu situación y qué curso y horas necesitas.', 'Revisamos las solicitudes según los fondos disponibles.', 'Si se aprueba, cubriremos parte o todo el costo del curso.'] : ['Tell us about your situation and the course and hours you need.', 'We review applications as funds allow.', 'If approved, we will cover part or all of your course cost.']).map(item => <li key={item}>{item}</li>)}</ul>
            <p>{es ? 'La ayuda no está garantizada y depende de los fondos disponibles. Priorizamos a quienes ya confirmaron que su tribunal u oficial acepta nuestros certificados.' : 'This is not guaranteed and depends on available funds. We prioritize people who have already confirmed that their court or probation officer will accept our certificates.'}</p>
            <button className="btn-primary" onClick={onApplyForHelp}>{es ? 'Solicitar ayuda' : 'Apply for Help'}</button>
          </div>
        </div>
      </div>
    </section>
  </>;
}
