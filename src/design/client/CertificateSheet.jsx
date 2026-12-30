import React from 'react';
import { OfficialSealSvg } from '../shared/Icons.jsx';
import { certificateLookupAddress, spanishCourseTitle } from '../../certificate-public.mjs';
import { stateLabel } from '../../course-state-gate.mjs';
import { storeText } from '../../store-language.js';

const gloss = {
  display: 'block',
  marginTop: 3,
  fontWeight: 600,
  letterSpacing: 'normal',
  textTransform: 'none',
  color: 'var(--slate-500)',
};

function es(label) {
  return storeText('es', label);
}

// On paper a link is only its words, so the address is printed with it.
function LookupAddress({ locale }) {
  return <> <strong className="cert-lookup-address">{certificateLookupAddress(locale)}</strong></>;
}

function CaseLine({ locale, caseNumber }) {
  if (!caseNumber) return null;
  if (locale !== 'es') {
    return <div lang="en" style={{ fontSize: 14, fontWeight: 700, color: 'var(--navy)', marginBottom: 18 }}>Case number: {caseNumber}</div>;
  }
  return <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--navy)', marginBottom: 18 }}>
    <span lang="es">{es('Case number')}: {caseNumber}</span>
    <span lang="en" style={{ ...gloss, fontSize: 12 }}>Case number</span>
  </div>;
}

export function PortalCertificate({ cert, locale, pageLang }) {
  if (locale !== 'es') {
    return <div className="certificate-printable" lang={pageLang === 'es' ? 'en' : undefined}>
      <div className="certificate-inner-frame">
        <OfficialSealSvg size={76} locale={locale} />
        <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--teal)', marginTop: 12 }}>
          {cert.demo ? 'Sample Certificate' : 'Certificate of Completion'}
        </div>
        <div style={{ fontSize: 14, color: 'var(--slate-500)', margin: '8px 0 18px' }}>
          {cert.demo ? 'Demonstration only · no instructional credit' : 'Issued by CourtOrdered.me Online Education'}
        </div>
        <div style={{ fontSize: 14, color: 'var(--slate-700)' }}>This certifies that</div>
        <div style={{ fontSize: 32, fontWeight: 800, color: 'var(--navy)', margin: '8px 0' }}>
          {cert.clientName}
        </div>
        <div style={{ fontSize: 15, color: 'var(--slate-700)', maxWidth: 520, margin: '0 auto 22px' }}>
          has successfully completed all required coursework, instructional hours, and knowledge checkpoints for
        </div>
        <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>
          {cert.courseTitle}
        </div>
        <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--navy)', marginBottom: 28 }}>
          {cert.demo ? 'No instructional credit' : cert.hoursCompleted + ' Instructional Hours Completed'}
        </div>
        <CaseLine locale="en" caseNumber={cert.caseNumber} />
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, borderTop: '1px solid var(--border)', paddingTop: 18, fontSize: 13, color: 'var(--slate-500)' }}>
          <span>Completion Date: <strong style={{ color: 'var(--navy)' }}>{cert.completionDate}</strong></span>
          <span>Certificate ID: <strong style={{ color: 'var(--navy)' }}>{cert.id}</strong></span>
          <a href={'/?verify=' + cert.id}>Verify this certificate<LookupAddress locale="en" /></a>
        </div>
      </div>
    </div>;
  }

  const hoursEn = cert.hoursCompleted + ' Instructional Hours Completed';
  const hoursEs = es('{count} Instructional Hours Completed').replace('{count}', cert.hoursCompleted);
  const courseName = spanishCourseTitle(cert);
  return <div className="certificate-printable certificate-bilingual">
    <div className="certificate-inner-frame">
      <OfficialSealSvg size={76} locale={locale} />
      <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--teal)', marginTop: 12 }}>
        <span lang="es">{cert.demo ? es('Sample Certificate') : es('Certificate of Completion')}</span>
        <span lang="en" style={{ ...gloss, fontSize: 11, letterSpacing: '0.08em' }}>{cert.demo ? 'Sample Certificate' : 'Certificate of Completion'}</span>
      </div>
      <div style={{ fontSize: 14, color: 'var(--slate-500)', margin: '8px 0 18px' }}>
        <span lang="es">{cert.demo ? es('Demonstration only · no instructional credit') : es('Issued by CourtOrdered.me Online Education')}</span>
        <span lang="en" style={{ ...gloss, fontSize: 12 }}>{cert.demo ? 'Demonstration only · no instructional credit' : 'Issued by CourtOrdered.me Online Education'}</span>
      </div>
      <div style={{ fontSize: 14, color: 'var(--slate-700)' }}>
        <span lang="es">{es('This certifies that')}</span>
        <span lang="en" style={{ ...gloss, fontSize: 12 }}>This certifies that</span>
      </div>
      <div style={{ fontSize: 32, fontWeight: 800, color: 'var(--navy)', margin: '8px 0' }}>
        {cert.clientName}
      </div>
      <div style={{ fontSize: 15, color: 'var(--slate-700)', maxWidth: 560, margin: '0 auto 22px' }}>
        <span lang="es">{es('has successfully completed all required coursework, instructional hours, and knowledge checkpoints for')}</span>
        <span lang="en" style={{ ...gloss, fontSize: 13, fontWeight: 500 }}>
          has successfully completed all required coursework, instructional hours, and knowledge checkpoints for
        </span>
      </div>
      <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>
        <span lang={courseName.lang}>{courseName.text}</span>
        {courseName.lang === 'es' ? <span lang="en" style={{ ...gloss, fontSize: 15, fontWeight: 700 }}>{cert.courseTitle}</span> : null}
      </div>
      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--navy)', marginBottom: 28 }}>
        <span lang="es">{cert.demo ? es('No instructional credit') : hoursEs}</span>
        <span lang="en" style={{ ...gloss, fontSize: 13 }}>{cert.demo ? 'No instructional credit' : hoursEn}</span>
      </div>
      <CaseLine locale="es" caseNumber={cert.caseNumber} />
      <div className="cert-bilingual-meta" style={{ borderTop: '1px solid var(--border)', paddingTop: 18, fontSize: 13, color: 'var(--slate-500)' }}>
        <span>
          <span lang="es">{es('Completion Date:')}</span>
          <span lang="en" style={{ ...gloss, fontSize: 11 }}>Completion Date:</span>
          <strong style={{ display: 'block', color: 'var(--navy)', marginTop: 4 }}>{cert.completionDate}</strong>
        </span>
        <span>
          <span lang="es">{es('Certificate ID:')}</span>
          <span lang="en" style={{ ...gloss, fontSize: 11 }}>Certificate ID:</span>
          <strong style={{ display: 'block', color: 'var(--navy)', marginTop: 4 }}>{cert.id}</strong>
        </span>
        <a href={'/?verify=' + cert.id}>
          <span lang="es">{es('Verify this certificate')}<LookupAddress locale="es" /></span>
          <span lang="en" style={{ ...gloss, fontSize: 11 }}>Verify this certificate<LookupAddress locale="en" /></span>
        </a>
      </div>
    </div>
  </div>;
}

export function certificateChipLabel(cert, locale) {
  const hours = cert.hoursCompleted;
  const issuedIn = stateLabel(cert.courtOrderState, locale);
  const state = issuedIn ? ` · ${issuedIn}` : '';
  if (locale === 'es') {
    const title = spanishCourseTitle(cert);
    return <span lang={title.lang}>{title.text} ({hours} h){state}</span>;
  }
  return `${cert.courseTitle} (${hours}h)${state}`;
}
