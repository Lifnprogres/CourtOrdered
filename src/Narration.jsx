import React, { useEffect, useRef, useState } from 'react';
import { storeText } from './store-language.js';

const appleVoiceNames = /^(Samantha|Daniel|Zarvox|Karr?en|Moira)(?: \((?:Enhanced|Premium)\))?$/i;
const preferenceKey = 'co-narrator-v1';
const profiles = [
  { id: 'clear', label: 'Clear', rate: 1, pitch: 1 },
  { id: 'warm', label: 'Warm', rate: 0.94, pitch: 1.05 },
  { id: 'measured', label: 'Measured', rate: 0.87, pitch: 0.92 },
  { id: 'bright', label: 'Bright', rate: 1.06, pitch: 1.14 }
];

const previewText = {
  en: 'Welcome to CourtOrdered.me. This is a preview of your selected narrator.',
  es: 'Te damos la bienvenida a CourtOrdered.me. Esta es una muestra de la voz elegida.'
};

function readPreferences() {
  try {
    return JSON.parse(localStorage.getItem(preferenceKey)) || {};
  } catch {
    return {};
  }
}

function nextChunk(text, start) {
  const remainder = text.slice(start);
  if (remainder.length <= 180) return remainder;
  const window = remainder.slice(0, 181);
  const clause = [...window.matchAll(/[.!?;:]\s|\n/g)].at(-1);
  if (clause && clause.index >= 30) return window.slice(0, clause.index + clause[0].length);
  const space = window.lastIndexOf(' ');
  return window.slice(0, space > 0 ? space + 1 : 180);
}

function readAlongParagraph(text, position) {
  return [...text.matchAll(/[^\r\n]+/g)].find(match =>
    match[0].trim() && match.index + match[0].length > position);
}

function chunkWords(text) {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:[’'-][\p{L}\p{M}\p{N}]+)*/gu)]
    .map(match => ({ start: match.index, end: match.index + match[0].length }));
}

function usesAppleVoices() {
  // iPadOS can report MacIntel when requesting desktop sites.
  return /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform) ||
    /Macintosh|iPhone|iPad|iPod/.test(navigator.userAgent);
}

export default function Narration({ lesson, orderId, trialIndex = null, locale = 'en' }) {
  const t = label => storeText(locale, label);
  const language = lesson.language === 'es' ? 'es' : 'en';
  const transcript = lesson.narrationScript?.trim() || lesson.text || '';
  const [prefs, setPrefs] = useState(readPreferences);
  const [voices, setVoices] = useState([]);
  const [status, setStatus] = useState('');
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reading, setReading] = useState({ position: 0, word: null });
  const readAlong = useRef(null);
  const activeWord = useRef(null);
  const [failedTracks, setFailedTracks] = useState({});
  const audio = useRef(null);
  const utterance = useRef(null);
  const generation = useRef(0);
  const highlightTimer = useRef(null);
  const speechPaused = useRef(false);
  const offset = useRef(0);
  const rate = Number(prefs.rate) || 1;
  const profile = profiles.find(item => item.id === prefs.profile) || profiles[0];
  const apple = usesAppleVoices();
  const matchingVoices = voices.filter(voice => {
    const matchesLanguage = voice.lang.toLowerCase().split(/[-_]/)[0] === language;
    const matchesProvider = apple ? voice.localService && (language === 'es' || appleVoiceNames.test(voice.name)) : /^Google\b/i.test(voice.name);
    return matchesLanguage && matchesProvider;
  });
  const noVoiceMessage = apple
    ? 'No Apple system voice is available for this language on your device.'
    : 'No Google voice is available for this language on your device.';
  const preference = language + '-' + profile.id;
  const voice = matchingVoices.find(item => item.voiceURI === prefs[preference]) ||
    matchingVoices[profiles.indexOf(profile) % (matchingVoices.length || 1)];
  const recording = prefs.recording || '';
  const recordings = lesson.narration?.provider === (apple ? 'apple' : 'google') ? lesson.narration : undefined;
  const availableRecordings = ['female', 'male'].filter(key => recordings?.[key] && !failedTracks[key]);
  const file = recording && recordings?.[recording];
  const stored = Boolean(file && !failedTracks[recording]);
  const paragraph = readAlongParagraph(transcript, reading.position);
  const word = paragraph && reading.word?.start >= paragraph.index ? reading.word : null;
  const recordingLanguage = language === 'es' ? '?lang=es' : '';

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const sync = () => setVoices(synth.getVoices());
    sync();
    synth.addEventListener('voiceschanged', sync);
    return () => {
      synth.removeEventListener('voiceschanged', sync);
      generation.current++;
      clearInterval(highlightTimer.current);
      synth.cancel();
    };
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate, stored]);

  useEffect(() => {
    const panel = readAlong.current;
    const word = activeWord.current;
    if (!panel || !word) return;
    const panelBounds = panel.getBoundingClientRect();
    const wordBounds = word.getBoundingClientRect();
    if (wordBounds.top < panelBounds.top + 16 || wordBounds.bottom > panelBounds.bottom - 16) {
      panel.scrollTop += wordBounds.top - panelBounds.top - panel.clientHeight / 3;
    }
  }, [reading.word]);

  function update(change) {
    setPrefs(previous => {
      const next = { ...previous, ...change };
      try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  function stop() {
    generation.current++;
    clearInterval(highlightTimer.current);
    speechPaused.current = false;
    window.speechSynthesis?.cancel();
    utterance.current = null;
    audio.current?.pause();
    setPlaying(false);
    setPaused(false);
  }

  function select(change) {
    stop();
    update(change);
    setStatus('');
  }

  function speak(preview = false) {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      setStatus(t('Device narration is unavailable. Please read the transcript.'));
      return;
    }
    if (!voice) {
      setStatus(t(noVoiceMessage));
      return;
    }
    stop();
    setStatus('');
    const text = preview ? previewText[language] : transcript;
    const id = generation.current;
    function playChunk(start) {
      if (generation.current !== id) return;
      const nextParagraph = preview ? null : readAlongParagraph(text, start);
      const position = nextParagraph ? Math.max(start, nextParagraph.index) : start;
      const limit = nextParagraph ? nextParagraph.index + nextParagraph[0].length : text.length;
      const chunk = (preview || nextParagraph) ? nextChunk(text.slice(0, limit), position) : '';
      if (!chunk) {
        setPlaying(false);
        setPaused(false);
        if (!preview) offset.current = 0;
        return;
      }
      if (!preview) setReading({ position, word: null });
      const speech = new SpeechSynthesisUtterance(chunk);
      speech.lang = voice.lang;
      speech.voice = voice;
      speech.rate = Math.min(2.25, rate * profile.rate);
      speech.pitch = profile.pitch;
      utterance.current = speech;
      if (!preview) {
        const words = chunkWords(chunk);
        let displayed;
        const showWord = word => {
          if (!word || word === displayed || generation.current !== id) return;
          displayed = word;
          offset.current = position + word.start;
          setReading({ position: offset.current, word: { start: offset.current, end: position + word.end } });
        };
        speech.onstart = () => {
          if (generation.current !== id) return;
          showWord(words[0]);
          let lastTick = performance.now();
          let elapsed = 0;
          // Some voices never emit word boundaries. Estimate progress until one arrives.
          highlightTimer.current = setInterval(() => {
            const now = performance.now();
            if (!speechPaused.current) elapsed += now - lastTick;
            lastTick = now;
            if (!speechPaused.current) {
              const index = Math.floor(elapsed * speech.rate * 170 / 60000);
              showWord(words[Math.min(index, words.length - 1)]);
            }
          }, 70);
        };
        speech.onboundary = event => {
          if (generation.current !== id || (event.name && event.name !== 'word')) return;
          const word = words.find(word => word.start <= event.charIndex && event.charIndex < word.end);
          if (!word) return;
          clearInterval(highlightTimer.current);
          showWord(word);
        };
      }
      speech.onend = () => {
        if (generation.current !== id) return;
        clearInterval(highlightTimer.current);
        if (!preview) offset.current = position + chunk.length;
        playChunk(position + chunk.length);
      };
      speech.onerror = () => {
        if (generation.current !== id) return;
        clearInterval(highlightTimer.current);
        setPlaying(false);
        setPaused(false);
        setStatus(t('Narration could not play. Try another voice or read the transcript.'));
      };
      synth.speak(speech);
    }
    setPlaying(true);
    playChunk(preview ? 0 : offset.current);
  }

  function togglePlayback() {
    if (!playing) {
      speak();
    } else if (paused) {
      speechPaused.current = false;
      window.speechSynthesis.resume();
      setPaused(false);
    } else {
      speechPaused.current = true;
      window.speechSynthesis.pause();
      setPaused(true);
    }
  }

  return <div className="audio-player">
    <h3>{t('Choose your narrator')}</h3>
    <div className="narration-profiles" role="group" aria-label={t('Narration voices')}>
      {profiles.map(item => <button key={item.id} type="button"
        aria-pressed={!stored && item.id === profile.id}
        onClick={() => select({ profile: item.id, recording: '' })}>{t(item.label)}</button>)}
    </div>
    {availableRecordings.length > 0 &&
      <div className="narration-profiles" role="group" aria-label={t('Recorded narration')}>
        {availableRecordings.map(key =>
          <button type="button" key={key} aria-pressed={stored && recording === key}
            onClick={() => select({ recording: key })}>{t('Recorded narration')} · {t(key === 'female' ? 'Woman' : 'Man')}</button>)}
      </div>}
    {stored ? <audio key={file} ref={audio} controls preload="metadata"
      onError={() => {
        setFailedTracks(tracks => ({ ...tracks, [recording]: true }));
        setStatus(t('Recording unavailable. You can use device narration or read the transcript.'));
      }}
      onLoadedMetadata={event => { event.currentTarget.playbackRate = rate; }}
      src={(trialIndex !== null ? '/api/trial/audio/' + trialIndex + '/' + recording
        : '/api/order/' + encodeURIComponent(orderId) + '/audio/' + recording) + recordingLanguage} />
      : <p className="narration-help">{t(voice
        ? (apple ? 'Choose from the Apple system voices available on your device.' : 'Choose from the Google voices available on your device.')
        : noVoiceMessage)}</p>}
    <div className="narration-settings">
      {!stored && matchingVoices.length > 0 && <label>{t('Voice')}
        <select className="form-control" value={matchingVoices.some(item => item.voiceURI === prefs[preference]) ? prefs[preference] : ''} onChange={event => select({ [preference]: event.target.value })}>
          <option value="">{t('Automatic voice')}</option>
          {matchingVoices.map(item => <option key={item.voiceURI} value={item.voiceURI}>{item.name} ({item.lang})</option>)}
        </select>
      </label>}
      <label>{t('Playback speed')}
        <select className="form-control" value={rate} onChange={event => select({ rate: Number(event.target.value) })}>
          {[0.75, 1, 1.25, 1.5, 2].map(value => <option key={value} value={value}>{value}×</option>)}
        </select>
      </label>
    </div>
    {!stored && <div className="narration-controls">
      <button type="button" className="btn-primary" disabled={!voice && !playing} onClick={togglePlayback}>{!playing ? t('▶ Play lesson') : paused ? t('▶ Resume') : t('Ⅱ Pause')}</button>
      <button type="button" className="btn-secondary" disabled={!voice} onClick={() => speak(true)}>{t('Preview voice')}</button>
      <button type="button" className="btn-secondary" onClick={() => { stop(); offset.current = 0; setReading({ position: 0, word: null }); }}>{t('Stop / restart')}</button>
    </div>}
    <p className="narration-help">{t('Voice settings are saved on this device. Playback speed does not shorten the required instructional timer.')}</p>
    {status && <p role="status">{status}</p>}
    {!stored && paragraph && <section className="narration-read-along" aria-label={t('Follow along')}>
      <h4>{t('Follow along')}</h4>
      <div className="narration-lyrics-viewport" ref={readAlong}>
        <p key={paragraph.index} lang={language} className="narration-lyrics">
          {word ? <>
            <span className="narration-lyrics-read">{transcript.slice(paragraph.index, word.start)}</span>
            <mark className="narration-lyrics-word" key={word.start} ref={activeWord}
              data-paused={!playing || paused}
              style={{ '--narration-word-duration': Math.round(60000 / (170 * Math.min(2.25, rate * profile.rate))) + 'ms' }}>
              {transcript.slice(word.start, word.end)}
            </mark>
            {transcript.slice(word.end, paragraph.index + paragraph[0].length)}
          </> : paragraph[0]}
        </p>
      </div>
    </section>}
    <details className="narration-transcript"><summary>{t('Read transcript')}</summary><p className="reading">{transcript}</p></details>
  </div>;
}
