const refundEn = 'If the authority that ordered the course rejects your certificate after you complete the course, you can request a refund of the full amount paid by uploading the rejection letter in your client portal within 30 days of receiving the rejection. Staff review the request. Court acceptance is not guaranteed.';
const refundEs = 'Si la autoridad que ordenó el curso rechaza tu certificado después de completar el curso, puedes solicitar el reembolso del monto total pagado subiendo la carta de rechazo en tu portal de cliente dentro de los 30 días posteriores al rechazo. El equipo revisa la solicitud. La aceptación del tribunal no está garantizada.';
const confirmEn = 'Confirm with your court, probation officer, or supervising authority before you enroll.';
const confirmEs = 'Confirma con tu tribunal, oficial de libertad condicional o autoridad supervisora antes de inscribirte.';
const paceEn = 'This self-paced course is $1 per hour for the length you select. You can read or listen on your schedule.';
const paceEs = 'Este curso a tu propio ritmo cuesta $1 por hora según la duración que elijas. Puedes leer o escuchar a tu ritmo.';

function overview(practicalEn, practicalEs) {
  return {
    en: `${practicalEn} ${paceEn} ${confirmEn} ${refundEn}`,
    es: `${practicalEs} ${paceEs} ${confirmEs} ${refundEs}`,
  };
}

export const topicOverviews = {
  'Anger Management': overview(
    'This course covers practical skills for recognizing triggers, managing emotional responses, and communicating more effectively under stress. Lessons include short readings or audio, timed engagement, and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para reconocer desencadenantes, manejar respuestas emocionales y comunicarse mejor bajo presión. Incluye lecturas o audios breves, participación cronometrada y preguntas de conocimiento.',
  ),
  'Theft & Shoplifting Awareness': overview(
    'This course covers practical topics such as why theft harms people and businesses, how impulse and opportunity affect choices, and how to plan lawful alternatives. Lessons use short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como el daño que el hurto causa a personas y negocios, cómo el impulso y la oportunidad influyen en las decisiones y cómo planear alternativas legales. Las lecciones usan lecturas o audios breves y preguntas cortas de conocimiento.',
  ),
  'Conflict Resolution': overview(
    'This course covers practical skills for naming a disagreement, listening before responding, and choosing a calmer next step. Lessons include short readings or audio, timed engagement, and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para nombrar un desacuerdo, escuchar antes de responder y elegir un siguiente paso más calmado. Incluye lecturas o audios breves, participación cronometrada y preguntas de conocimiento.',
  ),
  'Impulse Control': overview(
    'This course covers practical skills for noticing an urge, pausing, and choosing a response that fits the situation. Lessons include short readings or audio, timed engagement, and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para notar un impulso, hacer una pausa y elegir una respuesta adecuada a la situación. Incluye lecturas o audios breves, participación cronometrada y preguntas de conocimiento.',
  ),
  'Life Skills': overview(
    'This course covers practical everyday skills such as planning, following through, communicating needs, and handling common responsibilities. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre habilidades prácticas del día a día, como planear, cumplir lo acordado, comunicar necesidades y atender responsabilidades comunes. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Effective Communication': overview(
    'This course covers practical skills for speaking clearly, listening, and checking that the other person understood. Lessons include short readings or audio, timed engagement, and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para hablar con claridad, escuchar y comprobar que la otra persona entendió. Incluye lecturas o audios breves, participación cronometrada y preguntas de conocimiento.',
  ),
  'Cognitive Thinking & Decision Making': overview(
    'This course covers practical skills for gathering facts, weighing options, and choosing a next step you can explain. Lessons include short readings or audio, timed engagement, and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para reunir datos, comparar opciones y elegir un siguiente paso que puedas explicar. Incluye lecturas o audios breves, participación cronometrada y preguntas de conocimiento.',
  ),
  'Emotional Regulation': overview(
    'This course covers practical skills for noticing strong feelings, slowing the reaction, and returning to a workable next step. Lessons include short readings or audio, timed engagement, and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para notar emociones fuertes, frenar la reacción y volver a un siguiente paso posible. Incluye lecturas o audios breves, participación cronometrada y preguntas de conocimiento.',
  ),
  'Stress Management': overview(
    'This course covers practical skills for spotting stress signals, using a short reset, and returning to the task in front of you. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para reconocer señales de estrés, usar una pausa breve y volver a la tarea que tienes delante. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Victim Impact Awareness': overview(
    'This is a self-paced educational course about how harmful choices can affect other people, families, and communities. It is not an official victim impact panel. Lessons include short readings or audio and brief knowledge checks.',
    'Este es un curso educativo a tu propio ritmo sobre cómo las decisiones dañinas pueden afectar a otras personas, familias y comunidades. No es un panel oficial de impacto en las víctimas. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Bullying & Cyberbullying Prevention': overview(
    'This course covers practical topics such as recognizing bullying and cyberbullying, the effect on the person targeted, and safer ways to respond or get help. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como reconocer el acoso y el ciberacoso, el efecto en la persona afectada y formas más seguras de responder o pedir ayuda. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Truancy & School Attendance': overview(
    'This course covers practical topics such as why attendance matters, common barriers to getting to school, and simple plans for showing up. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como por qué importa la asistencia, obstáculos comunes para llegar a la escuela y planes sencillos para presentarte. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Child Abuse Prevention & Awareness': overview(
    'This is a self-paced educational course about recognizing harm, protecting children, and knowing when to seek help. It is not counseling, treatment, or legal advice. Lessons include short readings or audio and brief knowledge checks.',
    'Este es un curso educativo a tu propio ritmo sobre reconocer el daño, proteger a los niños y saber cuándo pedir ayuda. No es consejería, tratamiento ni asesoría legal. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Financial Responsibility': overview(
    'This course covers practical topics such as tracking money, planning for bills, and making spending choices you can explain. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como llevar el control del dinero, planear los pagos y tomar decisiones de gasto que puedas explicar. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Accountability & Responsible Choices': overview(
    'This course covers practical skills for owning a choice, repairing harm where you can, and planning a more responsible next step. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para asumir una decisión, reparar el daño cuando sea posible y planear un siguiente paso más responsable. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Healthy Relationships & Boundaries': overview(
    'This course covers practical skills for stating a boundary, respecting another person’s limits, and leaving a conversation that is no longer safe or respectful. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre habilidades prácticas para expresar un límite, respetar los límites de otra persona y salir de una conversación que ya no es segura o respetuosa. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Gambling Awareness': overview(
    'This course covers practical topics such as how gambling can escalate, the costs beyond money, and ways to pause before the next bet. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como cómo pueden aumentar las apuestas, los costos más allá del dinero y formas de hacer una pausa antes de la siguiente apuesta. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Vandalism & Property Responsibility': overview(
    'This course covers practical topics such as why damaging property harms owners and communities, and how to choose repair and lawful alternatives. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como el daño que causa deteriorar la propiedad de otras personas y comunidades, y cómo elegir la reparación y alternativas legales. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'Social Media & Digital Responsibility': overview(
    'This course covers practical topics such as posting with care, protecting private information, and responding to online conflict without escalating it. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como publicar con cuidado, proteger información privada y responder a un conflicto en línea sin aumentarlo. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
  'E-Bike & E-Scooter Safety': overview(
    'This course covers practical topics such as checking equipment, sharing roads and paths, and riding with attention to other people nearby. Lessons include short readings or audio and brief knowledge checks.',
    'Este curso cubre temas prácticos como revisar el equipo, compartir calles y caminos, y circular con atención a las personas cercanas. Incluye lecturas o audios breves y preguntas de conocimiento.',
  ),
};

export const hourMatchPromptEn = 'Select the exact number of hours listed on your court order or referral before checking out.';
export const hourMatchPromptEs = 'Selecciona exactamente la cantidad de horas indicada en tu orden judicial o referencia antes de pagar.';

export function topicOverview(topicName, locale = 'en') {
  const entry = topicOverviews[topicName];
  if (!entry) return '';
  return locale === 'es' ? entry.es : entry.en;
}

export function hourMatchPrompt(locale = 'en') {
  return locale === 'es' ? hourMatchPromptEs : hourMatchPromptEn;
}

export function sellableOverviewTopics() {
  return Object.keys(topicOverviews);
}
