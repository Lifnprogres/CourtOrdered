import React, { useEffect, useRef, useState } from 'react';
import './storefront.css';

const featured = ['Anger Management', 'Parenting Education', 'Substance Abuse Education', 'Conflict Resolution'];
const palette = ['#783c2c', '#215850', '#343e72', '#64466d', '#2c536c', '#6a4a22'];
const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function TopicTile({ topic, open }) {
  return <button className="topic-tile" style={{ '--tile-color': topic.color }} onClick={() => open(topic.name)}>
    <span aria-hidden="true">{topic.icon}</span>
    <strong>{topic.name}</strong>
    <span className="topic-arrow" aria-hidden="true">↗</span>
  </button>;
}

function DurationPicker({ topic, checkout }) {
  const [selectedId, setSelectedId] = useState(() => topic.courses.find(course => course.sellable)?.id ?? topic.courses[0].id);
  const ladder = useRef(null);
  const selected = topic.courses.find(course => course.id === selectedId) ?? topic.courses[0];

  function scroll(direction) {
    const rail = ladder.current;
    rail.scrollBy({ left: direction * rail.clientWidth * 0.75 });
  }

  return <div className="duration-page">
    <h1 id="topic-title" tabIndex={-1}>{topic.name}</h1>
    <div className="duration-heading">
      <h2 id="duration-label">Choose your course length</h2>
      <div className="duration-arrows">
        <button className="store-icon" aria-label="Scroll course lengths left" onClick={() => scroll(-1)}>←</button>
        <button className="store-icon" aria-label="Scroll course lengths right" onClick={() => scroll(1)}>→</button>
      </div>
    </div>
    <div className="duration-ladder" style={{ '--tile-color': topic.color }} role="group" aria-labelledby="duration-label" ref={ladder}>
      {topic.courses.map(course => <button key={course.id} aria-pressed={selected.id === course.id} onClick={() => setSelectedId(course.id)}>
        <strong>{course.demo ? 'Demo' : course.hours ? `${course.hours} ${course.hours === 1 ? 'hour' : 'hours'}` : 'Hours pending'}</strong>
        <small>{course.sellable ? 'Available' : 'Coming soon'}</small>
      </button>)}
    </div>
    <div className="duration-details" aria-live="polite">
      <h3>{selected.title}</h3>
      {selected.description && !selected.planned && <p>{selected.description}</p>}
      {selected.planned && selected.description && selected.priceCents === null && <p>{selected.description}</p>}
      {selected.demo && <p>Free demo · no court credit</p>}
      {selected.sellable && !selected.demo && <p>{price.format((selected.priceCents ?? selected.hours * 100) / 100)}</p>}
      {!selected.sellable && <p>Enrollment is currently unavailable for this option.</p>}
    </div>
    {selected.sellable && <div className="duration-actions">
      <button onClick={() => checkout(selected, selected.demo ? 'demo' : 'zelle')}>{selected.demo ? 'Try demo' : 'Enroll with Zelle'}</button>
      {!selected.demo && selected.cardEnabled && <button onClick={() => checkout(selected, 'stripe')}>Pay by card</button>}
    </div>}
  </div>;
}

function readTopic() {
  return new URLSearchParams(location.hash.slice(1)).get('topic');
}

export default function Storefront({ catalog, checkout, categoryFor, query, clearSearch }) {
  const [activeTopic, setActiveTopic] = useState(readTopic);
  const term = query.trim().toLowerCase();
  useEffect(() => {
    const update = () => setActiveTopic(readTopic());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  useEffect(() => {
    if (activeTopic && !term) {
      window.scrollTo(0, 0);
      document.getElementById('topic-title')?.focus({ preventScroll: true });
    }
  }, [activeTopic, term, catalog.length]);
  const groups = new Map();
  for (const course of catalog) {
    const name = course.demo ? course.title : categoryFor(course);
    if (!groups.has(name)) {
      groups.set(name, { name, icon: course.icon || '◈', color: palette[groups.size % palette.length], courses: [] });
    }
    groups.get(name).courses.push(course);
  }

  const topics = Array.from(groups.values());
  for (const topic of topics) {
    topic.courses.sort((first, second) => (first.hours || Infinity) - (second.hours || Infinity));
  }

  const recommendations = topics.filter(topic =>
    featured.includes(topic.name) || topic.courses.some(course => course.sellable)
  ).sort((first, second) => Number(second.courses.some(course => course.sellable)) - Number(first.courses.some(course => course.sellable))).slice(0, 5);
  const matches = topics.filter(topic => topic.name.toLowerCase().includes(term) ||
    topic.courses.some(course => `${course.title} ${course.description ?? ''}`.toLowerCase().includes(term)));
  const current = term ? null : groups.get(activeTopic);
  const openTopic = name => {
    clearSearch();
    location.hash = new URLSearchParams({ topic: name }).toString();
  };
  if (current) return <div className="storefront store-content">
    <a className="topic-back" href="#course-topics">← All course topics</a>
    <DurationPicker key={current.name} topic={current} checkout={checkout} />
  </div>;

  return <div className="storefront">
    {!term && <div className="store-hero">
      <div>
        <h1>Find the right<br />online class.</h1>
        <p>Choose your topic and required hours. Read or listen on your schedule.</p>
        <a className="store-cta" href="#course-topics">Browse courses</a>
      </div>
      <div className="store-hero-art" aria-hidden="true"><span>◉</span><span>✦</span><span>◈</span></div>
    </div>}
    <div className="store-content">
      {!term && recommendations.length > 0 && <div className="store-shelf">
        <h2>Recommended classes</h2>
        <div className="topic-rail">
          {recommendations.map(topic => <TopicTile key={topic.name} topic={topic} open={openTopic} />)}
        </div>
      </div>}
      {!term && <div className="store-benefits">
        <div><h3>Read or listen</h3><p>Choose how you work through each lesson.</p></div>
        <div><h3>Learn on your schedule</h3><p>Pick up where you left off.</p></div>
        <div><h3>Get your certificate</h3><p>Access and reprint it after completion.</p></div>
      </div>}
      <div id="course-topics" className="store-shelf">
        <div className="store-search">
          <h2>{term ? 'Search results' : 'Choose your course'}</h2>
        </div>
        <div className="topic-grid">
          {matches.map(topic => <TopicTile key={topic.name} topic={topic} open={openTopic} />)}
        </div>
        {!matches.length && <p>{term ? 'No topics match your search.' : 'No course topics are listed yet.'}</p>}
      </div>
      {!term && <div className="store-benefits store-acceptance">
        <div><h3>Check with your court first</h3><p>Confirm that your court accepts the specific course before you enroll.</p></div>
        <div><h3>Full course-price refund</h3><p>If your certificate is rejected, you can request a refund.</p></div>
      </div>}
    </div>
  </div>;
}
