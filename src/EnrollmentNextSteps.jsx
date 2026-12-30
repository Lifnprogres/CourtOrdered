import { enrollmentNextSteps } from './enrollment-next.mjs';
import React from 'react';

export function EnrollmentNextSteps({ locale = 'en', includeCourses = false }) {
  const copy = enrollmentNextSteps(locale, { includeCourses });
  return <section className="enrollment-next" aria-labelledby="enrollment-next-heading">
    <h2 id="enrollment-next-heading">{copy.heading}</h2>
    <p>{copy.intro}</p>
    <ul>
      {copy.links.map(item => <li key={item.href}><a href={item.href}>{item.label}</a></li>)}
    </ul>
    <p>{copy.refund}</p>
  </section>;
}
