import { refundExactEn, refundSummaryEs } from './public-copy.mjs';

export const partnerPaths = { en: '/partners/', es: '/es/aliados/' };

// A made-up certificate. The demo flag prints "Sample Certificate" and "no instructional credit" on it.
export const sampleCertificate = {
  demo: true,
  clientName: 'Alex Example',
  courseTitle: 'Theft & Shoplifting Awareness',
  courseTitleEs: 'Concientización sobre el hurto',
  hoursCompleted: 4,
  completionDate: '01/15/2030',
  id: 'SAMPLE-ONLY',
};

export const partnerCopy = {
  en: {
    title: 'Referral Kit for Law Offices and Programs | CourtOrdered.me',
    description: 'A printable kit for law offices, probation staff, and community programs: course catalog with lengths and prices, a referral guide, client wording, and a fictional certificate example. Court acceptance varies.',
    heading: 'Referral kit for law offices and programs',
    intro: 'Use this page if clients ask you about online education classes. It lists every course, its lengths and prices, shows what a certificate looks like, and gives you wording you can send. You can print it.',
    print: 'Print this kit',
    stepsHeading: 'How to refer a client',
    steps: [
      'Check the requirement first. Ask the court, probation officer, or program whether an online, self-paced class is allowed, and which topic, hours, and proof they need.',
      'Pick the matching topic and length from the catalog below. The hours should match the order or referral.',
      'Send the client the course link. They create their own account, pay $1 per hour, and study in English or Spanish on a phone, tablet, or computer.',
      'The client gives you or the court the certificate. Anyone can check its ID on our verification page.',
    ],
    guideLink: 'The 5 questions to ask before enrolling',
    messageHeading: 'Wording you can send to a client',
    message: 'CourtOrdered.me offers self-paced online classes in English and Spanish at $1 per hour. Before you enroll, ask your court, probation officer, or program if they accept an online class, and confirm the topic and number of hours. Court acceptance is not guaranteed. Courses: https://courtordered.me/courses/',
    copy: 'Copy this wording',
    copied: 'Copied.',
    copyFailed: 'Copying did not work. Please select the text and copy it.',
    catalogHeading: 'Course catalog',
    catalogIntro: 'These are the courses on sale now. The price is $1 per hour for the length chosen.',
    columns: ['Course', 'Listed lengths (hours)', 'Price'],
    empty: 'The course list could not be loaded. Please reload the page or see the courses page.',
    certificateHeading: 'What a certificate looks like',
    certificateIntro: 'This example is fictional. The person is made up and the certificate ID does not work.',
    certificateFactsHeading: 'What a real certificate shows',
    certificateFacts: ['The client’s name', 'The course and the hours completed', 'The completion date', 'A certificate ID anyone can check', 'The case number, if the client adds one'],
    verify: 'Check a certificate',
    knowHeading: 'Good to know',
    know: [
      'We are an independent education provider. We are not part of any court, and no court has to accept our certificates.',
      'Our classes are education only. They are not therapy, treatment, or legal advice.',
      'Please do not send us client names, charges, or case numbers. Clients sign up themselves.',
      'If the authority that ordered the course rejects the certificate, the client can ask for a refund of the full amount paid by uploading the rejection letter. ' + refundExactEn,
    ],
    contactHeading: 'Questions',
    contact: 'Email us if your office needs a course outline or has a requirement that is not listed here.',
  },
  es: {
    title: 'Material de referencia para oficinas y programas | CourtOrdered.me',
    description: 'Material para imprimir, para oficinas legales, personal de libertad condicional y programas comunitarios: catálogo de cursos con duraciones y precios, guía de referencia, texto para clientes y un ejemplo ficticio de certificado. La aceptación varía.',
    heading: 'Material de referencia para oficinas legales y programas',
    intro: 'Usa esta página si tus clientes te preguntan por clases educativas en línea. Muestra todos los cursos con sus duraciones y precios, un ejemplo de certificado y un texto que puedes enviar. Puedes imprimirla.',
    print: 'Imprimir este material',
    stepsHeading: 'Cómo referir a un cliente',
    steps: [
      'Confirma primero el requisito. Pregunta al tribunal, al oficial de libertad condicional o al programa si se permite una clase en línea a ritmo propio, y qué tema, horas y comprobante piden.',
      'Elige en el catálogo de abajo el tema y la duración que correspondan. Las horas deben coincidir con la orden o la referencia.',
      'Envía al cliente el enlace del curso. El cliente crea su propia cuenta, paga $1 por hora y estudia en español o inglés en un teléfono, una tableta o una computadora.',
      'El cliente te entrega el certificado a ti o al tribunal. Cualquier persona puede comprobar su ID en nuestra página de verificación.',
    ],
    guideLink: 'Las 5 preguntas que conviene hacer antes de inscribirse',
    messageHeading: 'Texto que puedes enviar a un cliente',
    message: 'CourtOrdered.me ofrece clases en línea a tu propio ritmo, en español e inglés, por $1 la hora. Antes de inscribirte, pregunta a tu tribunal, oficial de libertad condicional o programa si aceptan una clase en línea, y confirma el tema y la cantidad de horas. La aceptación del tribunal no está garantizada. Cursos: https://courtordered.me/es/cursos/',
    copy: 'Copiar este texto',
    copied: 'Copiado.',
    copyFailed: 'No se pudo copiar. Selecciona el texto y cópialo.',
    catalogHeading: 'Catálogo de cursos',
    catalogIntro: 'Estos son los cursos disponibles ahora. El precio es de $1 por hora según la duración elegida.',
    columns: ['Curso', 'Duraciones publicadas (horas)', 'Precio'],
    empty: 'No se pudo cargar la lista de cursos. Vuelve a cargar la página o consulta la página de cursos.',
    certificateHeading: 'Cómo es un certificado',
    certificateIntro: 'Este ejemplo es ficticio. La persona es inventada y el ID del certificado no funciona.',
    certificateFactsHeading: 'Qué muestra un certificado real',
    certificateFacts: ['El nombre del cliente', 'El curso y las horas completadas', 'La fecha de finalización', 'Un ID de certificado que cualquiera puede comprobar', 'El número de caso, si el cliente lo agrega'],
    verify: 'Comprobar un certificado',
    knowHeading: 'Lo que conviene saber',
    know: [
      'Somos un proveedor educativo independiente. No formamos parte de ningún tribunal, y ningún tribunal está obligado a aceptar nuestros certificados.',
      'Nuestras clases son solo educativas. No son terapia, tratamiento ni asesoría legal.',
      'No nos envíes nombres de clientes, cargos ni números de caso. Los clientes se inscriben por su cuenta.',
      refundSummaryEs,
    ],
    contactHeading: 'Preguntas',
    contact: 'Escríbenos si tu oficina necesita el temario de un curso o tiene un requisito que no aparece aquí.',
  },
};

export function partnerRow(topic, locale) {
  const es = locale === 'es';
  const hours = [...new Set(topic.courses.map(course => course.hours))];
  const money = cents => '$' + (cents % 100 ? (cents / 100).toFixed(2) : cents / 100);
  const prices = topic.courses.map(course => Number(course.priceCents));
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return {
    name: es ? topic.labelEs : topic.labelEn,
    href: es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`,
    hours: hours.join(', '),
    price: low === high ? money(low) : `${money(low)}\u2013${money(high)}`,
  };
}
