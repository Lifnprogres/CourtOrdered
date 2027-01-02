const support = 'support@courtordered.me';

export const policyCopy = {
  privacy: {
    en: {
      title: 'Privacy Policy',
      updated: 'January 2, 2027',
      paragraphs: [
        'This policy describes how CourtOrdered.me handles information when you use this education website. It is not legal advice.',
        'CourtOrdered.me offers self-paced educational courses priced at $1 per hour for a listed course length. We are an independent education provider. Completing a course does not guarantee that a court or supervising authority will accept the certificate.',
        'When you create an account, we store your name, email address, and a salted hash of your password. We do not store the password itself. A sign-in cookie keeps you signed in on this browser. If you use Google sign-in, we store the link needed to recognize that Google account.',
        'When you enroll, we store the course, the hours you selected, your progress, and the court-acceptance details you submit: legal name, court city, court state, supervising authority, and the date you confirmed acceptance. We use that information to run the course and, when a certificate is issued, to print it.',
        'If you choose to enter a case number for your certificate, we store it with your order only to show it on your certificate. It is visible only to you and never appears on the public verification page. You can remove it at any time in your client portal; a removed case number may remain in our backups for a limited time before it is deleted.',
        'Anyone with a certificate ID can open the public verification page at /api/verify. That page shows the legal name on the certificate, the course title, the hours, and the completion date. It does not show an email address, payment details, or the rejection letter.',
        'If a supervising authority rejects a certificate, you can request a full refund of the amount paid from your account. The request asks for the rejection date, a short description with authority contact information, and an upload of the rejection letter (PDF, JPG, PNG, or a phone photo). We store that upload so staff can review the request. A request is not an automatic refund.',
        'The standard price is $1 per hour. Zelle, when offered, includes a 10% discount. Those payments go to Company Pro LLC (Develup Consulting LLC), the company that receives CourtOrdered.me payments. Your bank may show that name. Card and wallet payments are processed by Stripe. PayPal payments are processed by PayPal. We store the payment method, amount, and the references needed to match a payment or a refund. We do not store full card numbers.',
        'Support messages you send from your account are stored so we can reply. Please leave out case numbers and other sensitive details you do not need to share.',
        'We use this information to provide courses, certificates, payment matching, refund review, account recovery, and support. We do not sell your personal information.',
        'We keep account, course, certificate, payment, and refund records for as long as needed to provide the service, verify certificates, review refunds, and meet legal obligations. You can email ' + support + ' to ask about your account information.',
        'Password reset links are single-use, expire after one hour, and are stored only as a hash. The raw link is not kept in the server mail queue. If email delivery is not configured on a server, that server cannot send the reset message.',
        'Optional Microsoft Clarity analytics may run only on public marketing pages, FAQ pages, and sellable course-information pages in English and Spanish. Clarity stays off until you opt in. It never runs on signed-in sessions, lessons, quizzes, certificates, account pages, checkout or payments, admin pages, or pages for courses that are not offered. We do not send your name, email address, user ID, or other personal account details to Clarity. Advertising storage stays denied. You can decline analytics or withdraw consent at any time from Analytics choices. If your browser sends a Global Privacy Control or Do Not Track signal, we treat that as an opt-out. Microsoft receives the analytics data that Clarity collects; Microsoft’s privacy statement applies to that data.',
      ],
    },
    es: {
      title: 'Política de privacidad',
      updated: '2 de enero de 2027',
      paragraphs: [
        'Esta política describe cómo CourtOrdered.me maneja la información cuando usas este sitio educativo. No es asesoría legal.',
        'CourtOrdered.me ofrece cursos educativos a tu propio ritmo a $1 por hora para una duración publicada. Somos un proveedor educativo independiente. Completar un curso no garantiza que un tribunal o autoridad supervisora acepte el certificado.',
        'Cuando creas una cuenta, guardamos tu nombre, correo y un hash con sal de tu contraseña. No guardamos la contraseña en texto. Una cookie de sesión mantiene la sesión en este navegador. Si usas el inicio de sesión con Google, guardamos el enlace necesario para reconocer esa cuenta.',
        'Cuando te inscribes, guardamos el curso, las horas que elegiste, tu progreso y los datos de aceptación que envías: nombre legal, ciudad, estado, autoridad supervisora y la fecha en que confirmaste la aceptación. Usamos esos datos para impartir el curso y, si se emite un certificado, para imprimirlo.',
        'Si decides escribir un número de caso para tu certificado, lo guardamos con tu pedido solo para mostrarlo en tu certificado. Solo tú puedes verlo y nunca aparece en la página pública de verificación. Puedes eliminarlo en cualquier momento desde tu portal de cliente; un número de caso eliminado puede permanecer en nuestras copias de seguridad durante un tiempo limitado antes de borrarse.',
        'Cualquier persona con el ID de un certificado puede abrir la página pública de verificación en /api/verify. Esa página muestra el nombre legal del certificado, el título del curso, las horas y la fecha de finalización. No muestra el correo, los datos de pago ni la carta de rechazo.',
        'Si una autoridad supervisora rechaza el certificado, puedes solicitar el reembolso total del precio del curso desde tu cuenta después de completar el curso. La solicitud pide la fecha del rechazo, un breve detalle de contacto de la autoridad y la carta de rechazo. Guardamos ese archivo fuera del registro principal de la cuenta para que el equipo pueda revisarlo. Enviar la solicitud no es un reembolso automático.',
        'El precio estándar es $1 por hora. Zelle, cuando se ofrece, incluye un descuento del 10%. Esos pagos se envían a Company Pro LLC (Develup Consulting LLC), la empresa que recibe los pagos de CourtOrdered.me. Tu banco puede mostrar ese nombre. Stripe procesa pagos con tarjeta y billetera. PayPal procesa pagos de PayPal. Guardamos el método de pago, el monto y las referencias necesarias. No guardamos números completos de tarjeta.',
        'Los mensajes de soporte que envías desde tu cuenta se guardan para poder responderte. No incluyas números de caso ni otros datos sensibles que no necesites compartir.',
        'No vendemos tu información personal. Conservamos los registros de la cuenta, el curso, el certificado, el pago y el reembolso el tiempo necesario para prestar el servicio, verificar certificados, revisar reembolsos y cumplir obligaciones legales. Puedes escribir a ' + support + ' para preguntar por la información de tu cuenta.',
        'Los enlaces para restablecer la contraseña se usan una sola vez, vencen en una hora y se guardan solo como hash. El enlace no se guarda en la bandeja de correo del servidor. Si el envío de correo no está configurado, ese servidor no puede enviar el mensaje.',
        'La analítica opcional de Microsoft Clarity puede funcionar solo en páginas públicas de marketing, preguntas frecuentes e información de cursos a la venta, en inglés y en español. Clarity permanece apagado hasta que aceptas. Nunca funciona en sesiones con la cuenta iniciada, lecciones, cuestionarios, certificados, páginas de la cuenta, pago, administración ni páginas de cursos que no se ofrecen. No enviamos a Clarity tu nombre, correo, identificador de usuario ni otros datos personales de la cuenta. El almacenamiento publicitario permanece denegado. Puedes rechazar la analítica o retirar el consentimiento en cualquier momento desde Opciones de analítica. Si tu navegador envía una señal de Global Privacy Control o Do Not Track, la tratamos como una exclusión. Microsoft recibe los datos de analítica que Clarity recopila; la declaración de privacidad de Microsoft aplica a esos datos.',
      ],
    },
  },
  terms: {
    en: {
      title: 'Terms of Use',
      updated: 'December 29, 2026',
      paragraphs: [
        'These terms cover use of CourtOrdered.me. They are the rules for this education website. They are not legal, medical, or financial advice, and they do not create an attorney-client relationship.',
        'CourtOrdered.me provides self-paced educational courses. You read or listen, spend the required time on each lesson, and answer short knowledge checks. Courses are not clinical treatment, counseling, or a licensed intervention program.',
        'Prices are $1 per hour for a listed course length. You choose one of the lengths shown for that topic. If the hour count you were given is not listed, contact support before you pay and we will tell you whether we can help. There is no subscription and no separate certificate fee.',
        'Zelle, when offered, includes a 10% discount, so that price is $0.90 per hour. Those payments go to Company Pro LLC (Develup Consulting LLC), the company that receives CourtOrdered.me payments. Your bank may show that name. Staff confirm Zelle payments manually after the deposit appears in the company bank account. Your course stays awaiting payment until that confirmation. Confirmation is not instant. Card, wallet, and PayPal payments confirm through those providers.',
        'Court acceptance is not guaranteed. We are an independent education provider and are not part of any court. Before you pay, confirm with your court or supervising authority that it will accept this specific online course and certificate. Domestic violence, DUI, and substance abuse listings on this site are educational courses only. They are not clinical treatment and they are not a substitute for a licensed program.',
        'If the authority that ordered the course rejects your certificate, you can request a refund of the full amount paid from your account. Sign in, open the completed course in your library, choose Apply for Refund, enter the date you received the rejection, describe the authority contact information, and upload the rejection letter. Submit the request within 30 days of receiving the rejection. Staff review the request. Approved requests are refunded the full amount paid through the original payment method. Sending a request does not itself move money. Court acceptance is not guaranteed. How the 30 days are counted: the day after you receive the rejection is day 1. The form stays open until day 30 ends in Hawaii: 5 a.m. Eastern the next morning, or 6 a.m. during daylight saving time.',
        'When a certificate is issued, you can reprint it from your account. The public verification page shows the certificate details for a valid certificate ID. You are responsible for keeping your sign-in details private. You can reset a forgotten password from the sign-in page when email delivery is available.',
        'Do not misuse the site, attempt to disrupt it, or upload files that are not your rejection letter. We may refuse a purchase or close an account that is used to abuse the service. Questions: ' + support + '.',
      ],
    },
    es: {
      title: 'Términos de uso',
      updated: '29 de diciembre de 2026',
      paragraphs: [
        'Estos términos rigen el uso de CourtOrdered.me. Son las reglas de este sitio educativo. No son asesoría legal, médica ni financiera.',
        'CourtOrdered.me ofrece cursos educativos a tu propio ritmo. Lees o escuchas, cumples el tiempo de cada lección y respondes controles breves. Los cursos no son tratamiento clínico, terapia ni un programa de intervención con licencia.',
        'El precio es $1 por hora para una duración publicada. Eliges una de las duraciones que se muestran para ese tema. Si la cantidad de horas que te pidieron no aparece, escribe a soporte antes de pagar. No hay suscripción ni cargo aparte por el certificado.',
        'Zelle, cuando se ofrece, incluye un descuento del 10% ($0.90 por hora). Esos pagos se envían a Company Pro LLC (Develup Consulting LLC), la empresa que recibe los pagos de CourtOrdered.me. Tu banco puede mostrar ese nombre. El equipo confirma esos pagos manualmente cuando el depósito aparece en la cuenta bancaria. El curso permanece en espera de pago hasta esa confirmación. La confirmación no es inmediata. Los pagos con tarjeta, billetera y PayPal se confirman por esos proveedores.',
        'La aceptación del tribunal no está garantizada. Somos un proveedor educativo independiente y no formamos parte de ningún tribunal. Confirma con tu autoridad supervisora, antes de pagar, que aceptará este curso en línea y su certificado. Los cursos de violencia doméstica, DUI y consumo de sustancias de este sitio son solo educativos. No son tratamiento clínico ni sustituyen un programa con licencia.',
        'Si la autoridad que ordenó el curso rechaza tu certificado, puedes solicitar el reembolso del monto total pagado desde tu cuenta después de completar el curso. Inicia sesión, abre el curso en tu biblioteca, elige Solicitar un reembolso, indica la fecha en que recibiste el rechazo, describe el contacto de la autoridad y adjunta la carta. Envíala dentro de 30 días de recibir el rechazo. El equipo revisa la solicitud. Si se aprueba, reembolsamos el monto total pagado por el método de pago original. Enviar la solicitud no mueve el dinero por sí solo. La aceptación del tribunal no está garantizada. Cómo se cuentan los 30 días: el día siguiente a la fecha en que recibes el rechazo es el día 1. El formulario sigue abierto hasta que termina el día 30 en Hawái: las 5 a. m. del día siguiente, hora del Este, o las 6 a. m. durante el horario de verano.',
        'Si se emite un certificado, puedes reimprimirlo desde tu cuenta. La página pública de verificación muestra el nombre legal, el curso, las horas y la fecha para un ID válido. No muestra el correo ni el pago. Eres responsable de mantener privada tu contraseña. Puedes restablecer una contraseña olvidada desde la página de inicio de sesión cuando el correo esté disponible. No uses el sitio de forma indebida ni subas archivos que no sean tu carta de rechazo. Preguntas: ' + support + '.',
      ],
    },
  },
  accessibility: {
    en: {
      title: 'Accessibility',
      updated: 'December 12, 2026',
      paragraphs: [
        'CourtOrdered.me is a self-paced education website. Courses are priced at $1 per hour for a listed length. If the authority that ordered the course rejects your certificate after you complete the course, you can request a refund of the full amount paid by uploading the rejection letter in your client portal within 30 days of receiving the rejection. Staff review the request. Approved requests are refunded the full amount paid. Court acceptance is not guaranteed. We want people to be able to read or listen to lessons on a phone, tablet, or computer. This page is not legal advice and it is not a claim that every screen meets every accessibility standard.',
        'Pages use headings, form labels, and visible keyboard focus. Buttons that open payment choices show an outline when focused. Error messages are marked so assistive technology can announce them. You can switch the storefront between English and Español.',
        'Lessons can be read or heard. Recorded narration includes a transcript. The instructional timer pauses when the screen is off or the page is hidden, unless recorded audio is still playing. When that pause happens, the lesson shows “Time paused — screen off.”',
        'If a file upload, timer, or control blocks you, email ' + support + ' and describe the page, the device, and what you were trying to do. We will help you reach the same material another way when we can.',
        'Need to talk to someone now? Call or text 988 — Veterans: call 988 and press 1, or text 838255. Pressing 1 is for voice calls. Texting 838255 reaches the Veterans Crisis Line. CourtOrdered.me does not provide crisis counseling, medical care, or clinical treatment.',
      ],
    },
    es: {
      title: 'Accesibilidad',
      updated: '12 de diciembre de 2026',
      paragraphs: [
        'CourtOrdered.me es un sitio educativo a tu propio ritmo. Los cursos cuestan $1 por hora para una duración publicada. Si la autoridad que ordenó el curso rechaza tu certificado después de completar el curso, puedes solicitar el reembolso del monto total pagado subiendo la carta de rechazo en tu portal de cliente dentro de 30 días de recibir el rechazo. El equipo revisa la solicitud. Si se aprueba, reembolsamos el monto total pagado. La aceptación del tribunal no está garantizada. Queremos que puedas leer o escuchar las lecciones en un teléfono, una tableta o una computadora. Esta página no es asesoría legal ni afirma que cada pantalla cumple todas las normas de accesibilidad.',
        'Las páginas usan encabezados, etiquetas de formulario y un contorno visible al navegar con el teclado. Los mensajes de error se marcan para que la tecnología de asistencia pueda anunciarlos. Puedes cambiar la tienda entre English y Español.',
        'Las lecciones se pueden leer o escuchar. La narración grabada incluye una transcripción. El temporizador se pausa cuando la pantalla está apagada o la página está oculta, salvo que el audio grabado siga reproduciéndose. En ese caso, la lección muestra “Tiempo en pausa — pantalla apagada”.',
        'Si una carga de archivo, un temporizador o un control te impide continuar, escribe a ' + support + ' e indica la página, el dispositivo y qué intentabas hacer.',
        '¿Necesitas hablar con alguien ahora? Llama al 988 y marca 2 para español, o envía la palabra AYUDA al 988 — Veteranos: llama al 988 y marca 1, o envía un mensaje al 838255. Marcar 1 o 2 funciona en la llamada, no en el mensaje de texto. El 838255 es la línea de texto para veteranos. CourtOrdered.me no ofrece consejería de crisis, atención médica ni tratamiento clínico.',
      ],
    },
  },
};
