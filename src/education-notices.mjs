export const educationNotices = {
  'Domestic Violence Awareness (Education Only)': {
    en: 'This is a self-paced educational course. It is not a certified batterer intervention program, counseling, or clinical treatment, and it is not legal advice. Completing it does not mean a court or supervising authority will accept it.',
    es: 'Este es un curso educativo a tu propio ritmo. No es un programa certificado de intervención para agresores, ni consejería, ni tratamiento clínico, ni asesoría legal. Completarlo no significa que un tribunal o autoridad supervisora lo acepte.',
  },
  'DUI/DWI Awareness (Education Only)': {
    en: 'This is a self-paced educational course. It is not a licensed DUI school, clinical treatment, or legal advice. Completing it does not mean a court or supervising authority will accept it.',
    es: 'Este es un curso educativo a tu propio ritmo. No es una escuela de DUI con licencia, ni tratamiento clínico, ni asesoría legal. Completarlo no significa que un tribunal o autoridad supervisora lo acepte.',
  },
  'Substance Abuse Education': {
    en: 'This is a self-paced educational course. It is not clinical treatment, a licensed substance abuse program, or medical or legal advice. Completing it does not mean a court or supervising authority will accept it.',
    es: 'Este es un curso educativo a tu propio ritmo. No es tratamiento clínico, ni un programa autorizado de consumo de sustancias, ni asesoría médica o legal. Completarlo no significa que un tribunal o autoridad supervisora lo acepte.',
  },
};

export function educationNotice(topic, locale = 'en') {
  const notice = educationNotices[topic];
  if (!notice) return '';
  return locale === 'es' ? notice.es : notice.en;
}
