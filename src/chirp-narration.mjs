export const chirpVoices = ['Aoede', 'Kore', 'Orus', 'Puck'];

export const chirpPreview = {
  en: 'Welcome to CourtOrdered.me. This is a preview of your selected narrator.',
  es: 'Te damos la bienvenida a CourtOrdered.me. Esta es una muestra de la voz elegida.'
};

export function narrationSegments(transcript) {
  const segments = [];
  let start = 0;
  while (start < transcript.length) {
    let end = Math.min(start + 950, transcript.length);
    if (end < transcript.length) {
      const split = transcript.lastIndexOf(' ', end - 1);
      if (split > start + 400) end = split + 1;
    }
    segments.push({ start, text: transcript.slice(start, end) });
    start = end;
  }
  return segments;
}
