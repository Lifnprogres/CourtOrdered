import { chirpVoices, narrationSegments } from './chirp-narration.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { storeText } from './store-language.js';

const isGoogleVoice = voice => /^Google\b/i.test(voice.name);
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

export default function Narration({ lesson, orderId, trialIndex = null, locale = 'en', recordedPlayback, lessonIndex }) {
  const t = label => storeText(locale, label);
  const language = lesson.language === 'es' ? 'es' : 'en';
  const transcript = lesson.narrationScript?.trim() || lesson.text || '';
  const [prefs, setPrefs] = useState(readPreferences);
  const [hasChirp, setHasChirp] = useState(false);
  const [trialGoogleFemale, setTrialGoogleFemale] = useState(null);
  const cloudAudio = useRef(null);
  const [voices, setVoices] = useState(() => window.speechSynthesis?.getVoices() ?? []);
  const [status, setStatus] = useState('');
  const [statusRole, setStatusRole] = useState('status');
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reading, setReading] = useState({ position: 0, word: null });
  const readAlong = useRef(null);
  const activeWord = useRef(null);
  const [failedTracks, setFailedTracks] = useState({});
  const [voicesFailed, setVoicesFailed] = useState(false);
  const [voicesAttempt, setVoicesAttempt] = useState(0);
  const player = useRef(null);
  const engine = useRef('');
  const resumeAt = useRef(new Map());
  const refocus = useRef(false);
  const audio = useRef(null);
  const utterance = useRef(null);
  const generation = useRef(0);
  const highlightTimer = useRef(null);
  const speechPaused = useRef(false);
  const offset = useRef(0);
  const rate = Number(prefs.rate) || 1;
  const profile = profiles.find(item => item.id === prefs.profile) || profiles[0];
  const matchesLanguage = voice => voice.lang.toLowerCase().split(/[-_]/)[0] === language;
  const appleDevice = usesAppleVoices();
  const appleVoices = appleDevice ? voices.filter(voice =>
    matchesLanguage(voice) && voice.localService && !isGoogleVoice(voice)) : [];
  const apple = appleVoices.length > 0 || (appleDevice && lesson.narration?.provider === 'apple' &&
    Boolean((lesson.narration.female && !failedTracks.female) || (lesson.narration.male && !failedTracks.male)));
  const cloudEligible = !apple && (orderId || trialIndex !== null);
  const savedGoogle = language === 'en' && lesson.narration?.provider === 'google' && lesson.narration?.female?.startsWith('wavenet-');
  const googleFemale = language === 'en' ? (trialGoogleFemale ?? lesson.narration?.googleFemale) : null;
  const preference = language + '-' + profile.id;
  const chirpPreference = prefs['chirp-' + language];
  const defaultRecording = googleFemale && !failedTracks.googleFemale ? 'googleFemale'
    : savedGoogle && !failedTracks.female ? 'female' : '';
  const preferredRecording = prefs.recording ?? (apple || prefs[preference] || chirpPreference ? '' : defaultRecording);
  const useChirp = Boolean(cloudEligible && hasChirp && !savedGoogle &&
    !(preferredRecording === 'googleFemale' && googleFemale && !failedTracks.googleFemale));
  const cloudVoice = chirpVoices.includes(chirpPreference) ? chirpPreference : chirpVoices[0];

  const matchingVoices = appleVoices.length ? appleVoices : voices.filter(voice => matchesLanguage(voice) && isGoogleVoice(voice));
  const noVoiceMessage = apple
    ? 'No Apple system voice is available for this language on your device.'
    : 'No Google voice is available for this language on your device.';
  const voice = matchingVoices.find(item => item.voiceURI === prefs[preference]) ||
    matchingVoices[profiles.indexOf(profile) % (matchingVoices.length || 1)];
  const canPlay = Boolean(useChirp || voice);
  const recording = useChirp ? '' : preferredRecording;
  const existingRecordings = (savedGoogle || lesson.narration?.provider === (apple ? 'apple' : 'google')) ? lesson.narration : undefined;
  const recordings = { ...existingRecordings, googleFemale };
  const availableRecordings = ['female', 'male', 'googleFemale'].filter(key =>
    (key === 'googleFemale' || !useChirp) && recordings[key] && !failedTracks[key]);
  const file = recording && recordings?.[recording];
  const stored = Boolean(file && !failedTracks[recording]);
  const paragraph = readAlongParagraph(transcript, reading.position);
  const word = paragraph && reading.word?.start >= paragraph.index ? reading.word : null;
  const recordingFailed = Object.keys(failedTracks).length > 0;
  const needsRetry = recordingFailed || (voicesFailed && !stored && !canPlay);
  const recordingLanguage = language === 'es' ? '?lang=es' : '';

  useEffect(() => {
    let active = true;
    if (cloudEligible || trialIndex !== null) {
      const url = '/api/narration/voices' + (trialIndex === null ? '' : '?trial=' + trialIndex);
      fetch(url).then(response => {
        if (!response.ok) throw new Error('Narration voices unavailable');
        return response.json();
      }).then(data => {
        if (active) {
          setVoicesFailed(false);
          setHasChirp(data.chirp === true);
          setTrialGoogleFemale(data.googleFemale ?? null);
        }
      }).catch(() => { if (active) setVoicesFailed(true); });
    }
    return () => { active = false; };
  }, [cloudEligible, trialIndex, voicesAttempt]);

  // A recording has its own controls, so a device voice that is still speaking could not be stopped any more.
  useEffect(() => {
    if (stored) stop();
  }, [stored]);

  // "Try again" disappears once it worked. Keyboard focus then goes to the player instead of the top of the page.
  useEffect(() => {
    if (!refocus.current || needsRetry) return;
    refocus.current = false;
    if (document.activeElement !== document.body) return;
    (audio.current || player.current?.querySelector('.narration-controls button:not(:disabled), .narration-profiles button'))?.focus({ preventScroll: true });
  });

  useEffect(() => () => {
    generation.current++;
    clearInterval(highlightTimer.current);
    const media = cloudAudio.current;
    if (media) {
      media.onpause = null;
      media.onerror = null;
      media.onplaying = null;
      media.onloadedmetadata = null;
      media.onended = null;
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
  }, []);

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
    const media = audio.current;
    if (!recordedPlayback || !stored || !media) return;
    const tracker = { media, session: crypto.randomUUID(), voice: recording, language, index: lessonIndex, maxRate: rate };
    recordedPlayback.current = tracker;
    const keepRate = () => { tracker.maxRate = Math.max(tracker.maxRate, media.playbackRate); };
    media.addEventListener('ratechange', keepRate);
    if ('mediaSession' in navigator && typeof MediaMetadata === 'function') {
      navigator.mediaSession.metadata = new MediaMetadata({ title: lesson.title, artist: 'CourtOrdered.me' });
    }
    return () => {
      media.removeEventListener('ratechange', keepRate);
      if (recordedPlayback.current === tracker) recordedPlayback.current = null;
      if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    };
  }, [recordedPlayback, stored, file, recording, language, lessonIndex, lesson.title]);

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
    cloudAudio.current?.pause();
    setPlaying(false);
    setPaused(false);
  }

  // A short loss of connection must not take the narration away until the page is reloaded.
  function tryAgain() {
    refocus.current = true;
    setStatus('');
    setFailedTracks({});
    if (voicesFailed) setVoicesAttempt(attempt => attempt + 1);
  }

  function select(change) {
    stop();
    update(change);
    setStatus('');
  }

  function playChirp(preview) {
    stop();
    setStatus('');
    const id = generation.current;
    const segments = preview ? [] : narrationSegments(transcript);
    const first = preview ? 0 : segments.findIndex(segment => segment.start + segment.text.length > offset.current);
    const media = cloudAudio.current ??= new Audio();
    const route = trialIndex !== null
      ? '/api/trial/chirp/' + trialIndex
      : '/api/order/' + encodeURIComponent(orderId) + '/chirp';

    function fail() {
      if (generation.current !== id) return;
      clearInterval(highlightTimer.current);
      setPlaying(false);
      setPaused(false);
      setStatusRole('alert');
      setStatus(t('Narration could not play. Try another voice or read the transcript.'));
    }

    function playSegment(index) {
      if (generation.current !== id) return;
      const segment = segments[index];
      if (!preview && !segment) {
        offset.current = 0;
        setPlaying(false);
        setPaused(false);
        return;
      }
      const words = segment ? chunkWords(segment.text) : [];
      const resumeIndex = segment ? words.findIndex(word => segment.start + word.end > offset.current) : -1;
      let shown = -1;
      function highlight() {
        if (generation.current !== id || !Number.isFinite(media.duration) || media.duration <= 0 || !words.length) return;
        const wordIndex = Math.min(words.length - 1, Math.floor(media.currentTime / media.duration * words.length));
        if (wordIndex === shown) return;
        shown = wordIndex;
        const word = words[wordIndex];
        offset.current = segment.start + word.start;
        setReading({ position: offset.current, word: { start: offset.current, end: segment.start + word.end } });
      }
      media.onloadedmetadata = () => {
        if (generation.current === id && resumeIndex > 0) media.currentTime = media.duration * resumeIndex / words.length;
      };
      media.onplaying = () => {
        if (generation.current !== id) return;
        clearInterval(highlightTimer.current);
        if (segment) {
          highlight();
          highlightTimer.current = setInterval(highlight, 75);
        }
      };
      media.onpause = () => clearInterval(highlightTimer.current);
      media.onerror = fail;
      media.onended = () => {
        if (generation.current !== id) return;
        clearInterval(highlightTimer.current);
        if (preview) setPlaying(false);
        else playSegment(index + 1);
      };
      media.src = route + '/' + cloudVoice + '/' + (preview ? 'preview' : index) + '?lang=' + language;
      media.playbackRate = rate;
      media.play().catch(fail);
    }
    engine.current = 'chirp';
    setPlaying(true);
    playSegment(first);
  }

  function speak(preview = false) {
    if (useChirp) { playChirp(preview); return; }
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      setStatusRole('alert');
      setStatus(t('Device narration is unavailable. Please read the transcript.'));
      return;
    }
    if (!voice) {
      setStatusRole('alert');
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
        setStatusRole('alert');
      setStatus(t('Narration could not play. Try another voice or read the transcript.'));
      };
      synth.speak(speech);
    }
    engine.current = 'device';
    setPlaying(true);
    playChunk(preview ? 0 : offset.current);
  }

  function togglePlayback() {
    if (!playing) {
      speak();
    } else if (paused) {
      speechPaused.current = false;
      if (engine.current === 'chirp') cloudAudio.current?.play().catch(() => stop());
      else window.speechSynthesis.resume();
      setPaused(false);
    } else {
      speechPaused.current = true;
      if (engine.current === 'chirp') cloudAudio.current?.pause();
      else window.speechSynthesis.pause();
      setPaused(true);
    }
  }

  return <div className="audio-player" ref={player}>
    <h3>{t('Choose your narrator')}</h3>
    {!useChirp && <div className="narration-profiles" role="group" aria-label={t('Narration voices')}>
      {profiles.map(item => <button key={item.id} type="button"
        aria-pressed={!stored && item.id === profile.id}
        onClick={() => select({ profile: item.id, recording: '' })}>{t(item.label)}</button>)}
    </div>}
    {availableRecordings.length > 0 &&
      <div className="narration-profiles" role="group" aria-label={t('Recorded narration')}>
        {availableRecordings.map(key =>
          <button type="button" key={key} aria-pressed={stored && recording === key}
            onClick={() => select({ recording: key })}>{key === 'googleFemale' ? t('Google voice · Woman') : `${t('Recorded narration')} · ${t(key === 'female' ? 'Woman' : 'Man')}`}</button>)}
      </div>}
    {stored ? <audio key={file} ref={audio} controls preload={prefs.recording == null ? 'none' : 'metadata'}
      onError={event => {
        // A second failure starts at 0, so the earlier place is kept.
        const earlier = resumeAt.current.get(file) || 0;
        resumeAt.current.set(file, event.currentTarget.currentTime || earlier);
        setFailedTracks(tracks => ({ ...tracks, [recording]: true }));
        setStatusRole('alert');
        setStatus(t('Recording unavailable. You can use device narration or read the transcript.'));
      }}
      onLoadedMetadata={event => {
        event.currentTarget.playbackRate = rate;
        // Another recording can load before the learner retries this one.
        const position = resumeAt.current.get(file);
        if (position > 0) event.currentTarget.currentTime = position;
        resumeAt.current.delete(file);
      }}
      src={(trialIndex !== null ? '/api/trial/audio/' + trialIndex + '/' + recording
        : '/api/order/' + encodeURIComponent(orderId) + '/audio/' + recording) + recordingLanguage} />
      : !useChirp && <p className="narration-help">{t(voice
        ? (appleVoices.length ? 'Choose from the Apple system voices available on your device.' : 'Choose from the Google voices available on your device.')
        : noVoiceMessage)}</p>}
    <div className="narration-settings">
      {useChirp && <label>{t('Voice')}
        <select className="form-control" value={cloudVoice} onChange={event => select({ ['chirp-' + language]: event.target.value })}>
          {chirpVoices.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
      {!useChirp && !stored && matchingVoices.length > 0 && <label>{t('Voice')}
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
      <button type="button" className="btn-primary" disabled={!canPlay && !playing} onClick={togglePlayback}>{!playing ? t('▶ Play lesson') : paused ? t('▶ Resume') : t('Ⅱ Pause')}</button>
      <button type="button" className="btn-secondary" disabled={!canPlay} onClick={() => speak(true)}>{t('Preview voice')}</button>
      <button type="button" className="btn-secondary" onClick={() => { stop(); offset.current = 0; setReading({ position: 0, word: null }); }}>{t('Stop / restart')}</button>
    </div>}
    <p className="narration-help">{t('Voice settings are saved on this device. Playback speed does not shorten the required instructional timer.')}</p>
    {stored && recordedPlayback && <p className="narration-help">{t("Recorded audio counts while it plays. If you are driving, wait until safely parked to answer the quiz.")}</p>}
    {status && <p role={statusRole}>{status}</p>}
    {voicesFailed && !stored && !canPlay && <p role="alert">{t('The connection failed. Check your network and try again.')}</p>}
    {needsRetry && <p><button type="button" className="btn-secondary" onClick={tryAgain}>{t('Try again')}</button></p>}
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
