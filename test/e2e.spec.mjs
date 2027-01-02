import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { expect, test } from '@playwright/test';

const angerTitleEs = 'Manejo de la ira: reconocer, hacer una pausa y planear';
const password = 'correct-horse';

async function signIn(page, email) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form.card').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Library' })).toBeVisible();
}

async function signInWhenReady(page, email) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  const submit = page.locator('form.card').getByRole('button', { name: 'Sign in' });
  await submit.click();
  const signedIn = page.getByRole('button', { name: email.startsWith('admin@') ? 'Admin' : 'Library' });
  const limited = page.getByRole('alert').filter({ hasText: 'Try again in one minute' });
  await expect(signedIn.or(limited)).toBeVisible();
  if (await limited.isVisible()) {
    await page.waitForTimeout(61_000);
    await submit.click();
  }
  await expect(signedIn).toBeVisible();
}

async function openAnger(page) {
  await page.goto('/');
  await page.getByRole('link', { name: /Anger Management/ }).first().click();
  await expect(page.locator('#topic-title')).toHaveText('Anger Management');
}

async function setHidden(page, hidden) {
  await page.evaluate(flag => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (flag ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test.describe.configure({ mode: 'serial' });

test('storefront links and future topics use the active design without restyling course details', async ({ page }) => {
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [home, index, topic] of [
      ['/', '/courses/', '/courses/anger-management/'],
      ['/es/', '/es/cursos/', '/es/cursos/manejo-de-la-ira/'],
    ]) {
      await page.goto(home);
      const link = page.locator('.hero-copy a');
      await expect(link).toHaveCSS('font-weight', '700');
      await expect(link).toHaveCSS('text-decoration-line', 'underline');
      await expect(link).toHaveCSS('text-underline-offset', '3px');
      const policy = home === '/es/' ? '/es/terminos/#refunds' : '/terms#refunds';
      const refundCopy = home === '/es/' ? 'monto total pagado' : 'full amount paid';
      await expect(link).toHaveAttribute('href', policy);
      for (const route of [home, index]) {
        if (route !== home) await page.goto(route);
        const section = page.locator('.future-topics');
        await expect(section).toHaveCSS('margin-top', '24px');
        await expect(section).toHaveCSS('padding-top', '20px');
        await expect(section).toHaveCSS('border-top-width', '1px');
        const toggle = section.locator('button[aria-controls="future-course-topics"]');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(section.locator('.future-topic-grid')).toHaveCSS('margin-top', '18px');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(section.locator('.future-topic-grid')).toHaveCount(0);
        if (route === home) {
          await link.click();
          await expect(page).toHaveURL(policy);
          await expect(page.locator('#refunds')).toBeFocused();
          await expect(page.locator('#refunds')).toContainText(refundCopy);
        }
      }
      await page.goto(topic);
      const details = page.locator('.store-course-details');
      await expect(details).toHaveCSS('margin-top', '22px');
      await expect(details).toHaveCSS('border-top-width', '0px');
      const terms = page.locator('.payment-assurance a');
      await expect(terms).toHaveAttribute('href', policy);
      await terms.click();
      await expect(page).toHaveURL(policy);
      await expect(page.locator('#refunds')).toBeFocused();
      await expect(page.locator('#refunds')).toContainText(refundCopy);
    }
  }
});

test('homepage hours follow the 4-hour course and hide test courses', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Listed lengths, from 4 hours to 8 hours').first()).toBeVisible();
  await expect(page.getByText(/from 1 hour/)).toHaveCount(0);
  await expect(page.getByText('UUID test course')).toHaveCount(0);
  const catalog = await page.request.get('/api/catalog');
  const courses = await catalog.json();
  expect(courses.some(course => course.id === '11111111-1111-4111-8111-111111111111')).toBe(false);
  for (const hidden of [
    'course-4e659669-1111-4111-8111-111111111111',
    'course-6db8a82d-2222-4222-8222-222222222222',
    'course-967ee702-3333-4333-8333-333333333333',
  ]) {
    expect(courses.some(course => course.id === hidden), hidden).toBe(false);
  }
  expect(courses.find(course => course.id === 'anger-4')).toMatchObject({ hours: 4, priceCents: 400, sellable: true, zelleEnabled: false });
});

test('bilingual search matches Estres and the full Spanish anger title', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Anger Management/ }).first()).toBeVisible();
  await page.locator('input[aria-label="Search courses"]').first().fill('Estres');
  await expect(page.getByRole('button', { name: /Stress Management/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Anger Management/ })).toHaveCount(0);
  await page.locator('input[aria-label="Search courses"]').first().fill(angerTitleEs);
  await expect(page.getByRole('link', { name: /Anger Management/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Stress Management/ })).toHaveCount(0);
  await page.locator('input[aria-label="Search courses"]').first().fill('Manejo del enojo');
  await expect(page.getByRole('link', { name: /Anger Management/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Stress Management/ })).toHaveCount(0);
  await page.locator('input[aria-label="Search courses"]').first().fill('DUI / DWI education');
  await expect(page.getByRole('button', { name: /DUI \/ DWI education/ })).toBeVisible();
  await page.getByRole('button', { name: /DUI \/ DWI education/ }).click();
  const stub = page.locator('.catalog-topic');
  await expect(page.locator('#topic-title')).toHaveText('DUI / DWI education');
  await expect(stub.getByText('Not offered yet.', { exact: true })).toHaveCount(1);
  await expect(stub.getByText("We don't offer this topic right now.")).toBeVisible();
  await expect(stub.getByRole('link', { name: /All course topics/ })).toBeVisible();
  await expect(stub.getByRole('link', { name: 'Browse available courses' })).toBeVisible();
  await expect(stub.getByRole('link', { name: 'support@courtordered.me' })).toBeVisible();
  await expect(stub.getByRole('heading', { name: 'Choose your course length' })).toHaveCount(0);
  await expect(stub.locator('.duration-card, .store-course-meta, .course-includes')).toHaveCount(0);
  await expect(stub.getByText('Includes:')).toHaveCount(0);
  await expect(stub.getByText(/before you pay/i)).toHaveCount(0);
  await expect(stub.getByText(/before you enroll/i)).toHaveCount(0);
  await expect(stub.getByText(/certificate/i)).toHaveCount(0);
  await expect(stub.getByRole('button', { name: /Coming soon|Not offered yet/ })).toHaveCount(0);
  await expect(page.locator('.enroll-total-price')).toHaveCount(0);
});

test('4-hour Anger Management at $4 stays on the sign-in card and after email sign-in', async ({ page }) => {
  await openAnger(page);
  await expect(page.getByRole('button', { name: /Coming soon/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /1 hour/ })).toHaveCount(0);
  await page.getByRole('button', { name: /4 hours/ }).click();
  await expect(page.getByText('$4.00').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enroll with Zelle' })).toHaveCount(0);
  await expect(page.getByText(/Save 10% with Zelle/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' }).click();
  const summary = page.getByRole('complementary', { name: 'Order summary' });
  await expect(summary).toContainText('Anger Management');
  await expect(summary).toContainText('4 hours');
  await expect(summary).toContainText('$4.00');
  await expect(summary).toContainText('Card + wallets');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-checkout'))).toContain('anger-4');
  await page.locator('input[name="email"]').fill('learner@example.com');
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form.card').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Client information & court acceptance' })).toBeVisible();
  await expect(page.getByText('Anger Management (4 hours)')).toBeVisible();
  await expect(page.getByText('$4.00')).toBeVisible();
});

test('Google success and Stripe cancel return to the same $4 checkout', async ({ page }) => {
  const saved = JSON.stringify({ courseId: 'anger-4', method: 'stripe' });
  await page.goto('/privacy');
  await page.evaluate(value => sessionStorage.setItem('courtordered-checkout', value), saved);
  await page.goto('/?google=success');
  await expect(page.getByRole('complementary', { name: 'Order summary' })).toContainText('$4.00');
  await expect(page.getByRole('heading', { name: 'My Classes' })).toHaveCount(0);

  await signIn(page, 'learner@example.com');
  await page.evaluate(value => sessionStorage.setItem('courtordered-checkout', value), saved);
  await page.goto('/?google=success');
  await expect(page.getByRole('heading', { name: 'Client information & court acceptance' })).toBeVisible();
  await expect(page.getByText('$4.00')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'My Classes' })).toHaveCount(0);

  await page.evaluate(value => sessionStorage.setItem('courtordered-checkout', value), saved);
  await page.goto('/?checkout=cancelled');
  await expect(page.getByRole('heading', { name: 'Client information & court acceptance' })).toBeVisible();
  await expect(page.getByText('Anger Management (4 hours)')).toBeVisible();
  await expect(page.getByText('$4.00')).toBeVisible();

  await page.evaluate(() => sessionStorage.removeItem('courtordered-checkout'));
  await page.goto('/?checkout=cancelled&course=anger-4&method=stripe');
  await expect(page.getByRole('heading', { name: 'Client information & court acceptance' })).toBeVisible();
  await expect(page.getByText('Anger Management (4 hours)')).toBeVisible();
  await expect(page.getByText('$4.00')).toBeVisible();
});

test('refund terms sit under the payment buttons and open /terms#refunds', async ({ page }) => {
  await openAnger(page);
  const note = page.locator('.payment-assurance');
  await expect(note).toContainText('Court acceptance is not guaranteed');
  await expect(note).toContainText('authority that ordered the course');
  await expect(note).toContainText('after you complete the course');
  await expect(note).toContainText('client portal within 30 days of receiving the rejection');
  await expect(note).toContainText('Staff review the request');
  await expect(note).toContainText('full amount paid');
  await note.getByRole('link', { name: 'Refund terms' }).click();
  await expect(page).toHaveURL(/\/terms#refunds$/);
  await expect(page.locator('#refunds')).toBeVisible();
  await expect(page.locator('#refunds')).toBeFocused();
  await expect(page.locator('#refunds')).toContainText('30 days');
  await expect(page.locator('#refunds')).toContainText('full amount paid');
  await expect(page.locator('#refunds')).toContainText('not guaranteed');
});

test('free trial survives refresh and does not count while the tab is hidden', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Free Trial Course · No Account Needed' }).click();
  await expect(page).toHaveURL(/trial=1/);
  await page.waitForFunction(() => {
    const text = document.querySelector('.timer-clock')?.textContent || '';
    return text.length > 0 && !text.startsWith('0:00');
  });
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.reload();
  await expect(page).toHaveURL(/trial=1/);
  const clock = await page.locator('.timer-clock').innerText();
  expect(clock.startsWith('0:00')).toBe(false);
  await page.waitForTimeout(2500);
  await expect(page.locator('.timer-clock')).toHaveText(clock);
  await page.getByRole('button', { name: '← Browse courses' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-trial'))).toBeNull();
  await expect(page).not.toHaveURL(/trial=1/);
});

test('paid lesson refresh resumes, and a hidden tab does not double-count', async ({ page }) => {
  await signIn(page, 'learner@example.com');
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: /Resume course/ }).first().click();
  await expect(page).toHaveURL(/order=order-live/);
  await expect.poll(async () => page.locator('.timer-clock').innerText(), { timeout: 15000 }).not.toMatch(/^0:00/);
  await page.waitForTimeout(500);
  const clock = await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    return document.querySelector('.timer-clock').textContent;
  });
  expect(clock.startsWith('0:00')).toBe(false);
  await page.waitForTimeout(12000);
  await setHidden(page, false);
  await page.waitForTimeout(1500);
  await expect(page.locator('.timer-clock')).toHaveText(clock);
  await page.reload();
  await expect(page).toHaveURL(/order=order-live/);
  await expect(page.getByRole('heading', { name: 'Pause and plan' })).toBeVisible();
  await expect(page.locator('.timer-clock')).toHaveText(clock);
});

test('recorded audio ticks do not add the same listening time twice', async ({ page }) => {
  await signIn(page, 'learner@example.com');
  const session = crypto.randomUUID();
  const body = seconds => ({ recorded: { index: 0, voice: 'female', language: 'en', session, seconds } });
  const first = await page.request.post('/api/order/order-audio/tick', { data: body(0) });
  expect(first.ok()).toBeTruthy();
  expect((await first.json()).elapsed).toBe(0);
  await page.waitForTimeout(1100);
  const second = await page.request.post('/api/order/order-audio/tick', { data: body(30) });
  expect(second.ok()).toBeTruthy();
  const progressed = await second.json();
  expect(progressed.elapsed).toBeGreaterThan(0);
  expect(progressed.elapsed).toBeLessThan(5);
  const third = await page.request.post('/api/order/order-audio/tick', { data: body(30) });
  expect((await third.json()).elapsed).toBe(progressed.elapsed);
});

test('completed-course refund upload, staff review, and sandbox refund', async ({ page }) => {
  const letter = path.join(os.tmpdir(), 'co-e2e-rejection.pdf');
  fs.writeFileSync(letter, '%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  await signIn(page, 'learner@example.com');
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Apply for Refund' }).click();
  await page.locator('#refund-date').fill(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  await page.locator('#refund-reason').fill('County probation rejected the certificate. The letter lists phone 555-0100.');
  await page.locator('#refund-evidence').setInputFiles(letter);
  await page.getByRole('button', { name: 'Submit refund request' }).click();
  await expect(page.getByText('Refund request under review')).toBeVisible();

  await page.getByText('Hi, Ada!').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin@example.com');
  await page.getByRole('button', { name: 'Admin' }).click();
  await expect(page.getByText('County probation rejected the certificate')).toBeVisible();
  const evidence = await page.request.get('/api/admin/refund/order-refund/evidence');
  expect(evidence.ok()).toBeTruthy();
  expect(evidence.headers()['content-type'] || '').toContain('pdf');
  page.once('dialog', dialog => dialog.accept('sandbox-ref-100'));
  await page.getByRole('button', { name: 'Record refund' }).click();
  await expect(page.getByText('Refunded').first()).toBeVisible();
});

test('a refund form left with Back does not open again, and a saved request is not shown as failed', async ({ page }) => {
  // Its own address, so this sign-in does not use up the limit for the tests after it.
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': '203.0.113.99' });
  // The shared order already has a refund here, so the list and the answers are filled in for this page only.
  let requested = false;
  let listDown = false;
  const refund = { status: 'requested' };
  await page.route('**/api/orders', async route => {
    if (listDown) return route.abort();
    const items = await (await route.fetch()).json();
    await route.fulfill({ json: items.map(item => item.id === 'order-refund' ? { ...item, refund: requested ? refund : undefined } : item) });
  });
  await page.route('**/api/order/order-refund', async route => {
    const item = await (await route.fetch()).json();
    await route.fulfill({ json: { ...item, refund: undefined } });
  });
  await page.route('**/api/order/order-refund/refund', route => {
    requested = true;
    listDown = true;
    return route.fulfill({ json: { id: 'order-refund', refund } });
  });
  const main = page.locator('#main-content');
  const dialog = page.getByRole('dialog', { name: 'Apply for Refund' });
  await signIn(page, 'learner@example.com');
  await page.goto('/?order=order-refund');
  await main.getByRole('button', { name: 'Apply for Refund' }).click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await page.locator('header').getByRole('button', { name: 'Library' }).click();
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('My Classes');
  await expect(main.getByRole('button', { name: 'Apply for Refund' })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await main.getByRole('button', { name: 'Apply for Refund' }).click();
  await page.locator('#refund-date').fill(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  await page.locator('#refund-reason').fill('Made-up court office, phone 555-0100.');
  await page.locator('#refund-evidence').setInputFiles({ name: 'letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.1\n%%EOF\n') });
  await dialog.getByRole('button', { name: 'Submit refund request' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(main.getByText('Refund request under review')).toBeVisible();
});

test('existing Zelle admin confirmation still works while new checkout is hidden', async ({ page }) => {
  await openAnger(page);
  await expect(page.getByRole('button', { name: 'Enroll with Zelle' })).toHaveCount(0);
  await signIn(page, 'learner@example.com');
  const blocked = await page.request.post('/api/buy', {
    data: {
      id: 'anger-8', method: 'zelle',
      acceptance: { confirmed: true, legalName: 'Ada Learner', city: 'Austin', state: 'TX', authority: 'County probation', date: '2026-12-01', paymentEmail: 'learner@example.com' },
    },
  });
  expect(blocked.status()).toBe(400);
  expect((await blocked.json()).error).toBe('Zelle not configured');

  await page.getByText('Hi, Ada!').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin@example.com');
  await page.getByRole('button', { name: 'Admin' }).click();
  const pendingZelle = page.locator('tr').filter({ hasText: 'learner@example.com' });
  await expect(pendingZelle.getByRole('button', { name: 'Confirm Zelle' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept('bank-ref-sandbox'));
  await pendingZelle.getByRole('button', { name: 'Confirm Zelle' }).click();
  await expect(page.locator('tr').filter({ hasText: 'learner@example.com' }).getByRole('button', { name: 'Confirm Zelle' })).toHaveCount(0);
});

test('checkout storage clears on browse, sign-out, and a successful purchase', async ({ page }) => {
  await openAnger(page);
  await page.getByRole('button', { name: /4 hours/ }).click();
  await page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-checkout'))).toContain('anger-4');
  await page.getByRole('button', { name: /CourtOrdered/ }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-checkout'))).toBeNull();

  await signIn(page, 'learner@example.com');
  await page.evaluate(() => sessionStorage.setItem('courtordered-checkout', JSON.stringify({ courseId: 'anger-4', method: 'stripe' })));
  await page.getByText('Hi, Ada!').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-checkout'))).toBeNull();

  await signIn(page, 'learner@example.com');
  await openAnger(page);
  await page.getByRole('button', { name: /4 hours/ }).click();
  await page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' }).click();
  await expect(page.getByRole('heading', { name: 'Client information & court acceptance' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-checkout'))).toContain('anger-4');
  // This buyer already has the course, so the form opens it instead of asking for payment details.
  await expect(page.getByText("You already have this course. You don't need to pay again.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to payment' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open my course' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('courtordered-checkout'))).toBeNull();
  await expect(page).toHaveURL(/order=order-live/);
});

test('mobile payment controls stay inside a 390px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAnger(page);
  const pay = page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' });
  const box = await pay.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
  const link = page.getByRole('link', { name: 'Refund terms' });
  const linkBox = await link.boundingBox();
  expect(linkBox.height).toBeGreaterThanOrEqual(44);
  expect(linkBox.x + linkBox.width).toBeLessThanOrEqual(391);
  const duration = page.getByRole('button', { name: /4 hours/ });
  const durationBox = await duration.boundingBox();
  expect(durationBox.height).toBeGreaterThanOrEqual(44);
});

function ldBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
}

test('crawlable pages expose semantic HTML, hreflang, and sellable-only schema', async ({ request }) => {
  const forbidden = /court-approved|accepted by all courts|guaranteed acceptance|money-back guarantee/i;
  const pages = ['/', '/es/', '/courses/anger-management/', '/es/cursos/manejo-de-la-ira/', '/faq/', '/es/preguntas-frecuentes/', '/about/', '/refunds/', '/terms/', '/privacy/', '/guides/', '/es/guias/', '/guides/how-to-confirm-court-acceptance/', '/guides/online-anger-management-class-guide/', '/guides/online-theft-shoplifting-class-guide/', '/guides/online-conflict-resolution-class-guide/', '/es/guias/clase-en-linea-de-resolucion-de-conflictos/', '/guides/online-impulse-control-class-guide/', '/es/guias/clase-en-linea-de-control-de-impulsos/', '/guides/online-victim-impact-awareness-class-guide/', '/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas/', '/guides/online-life-skills-class-guide/', '/es/guias/clase-en-linea-de-habilidades-para-la-vida/', '/guides/online-stress-management-class-guide/', '/es/guias/clase-en-linea-de-manejo-del-estres/', '/guides/online-effective-communication-class-guide/', '/es/guias/clase-en-linea-de-comunicacion-eficaz/', '/guides/online-cognitive-thinking-class-guide/', '/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/', '/guides/online-emotional-regulation-class-guide/', '/es/guias/clase-en-linea-de-regulacion-emocional/', '/guides/online-accountability-class-guide/', '/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/', '/guides/online-bullying-cyberbullying-class-guide/', '/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/', '/guides/online-vandalism-class-guide/', '/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/', '/guides/online-gambling-awareness-class-guide/', '/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/', '/guides/online-social-media-digital-responsibility-class-guide/', '/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/', '/guides/online-truancy-school-attendance-class-guide/', '/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/', '/guides/online-child-abuse-prevention-class-guide/', '/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/', '/guides/online-e-bike-e-scooter-safety-class-guide/', '/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/', '/guides/online-financial-responsibility-class-guide/', '/es/guias/clase-en-linea-de-responsabilidad-financiera/', '/guides/online-healthy-relationships-boundaries-class-guide/', '/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/'];
  const seen = new Set();
  for (const path of pages) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html, path).toContain('<h1');
    expect(html, path).toContain('<html lang="');
    expect(html, path).not.toContain('translate="no"');
    expect(html, path).not.toContain('notranslate');
    expect(html, path).toContain('rel="canonical"');
    expect(html, path).toContain('hreflang="en"');
    expect(html, path).toContain('hreflang="es"');
    expect(html, path).toContain('hreflang="x-default"');
    const title = html.match(/<title>([^<]*)<\/title>/)[1];
    const description = html.match(/<meta name="description" content="([^"]*)"/)[1];
    expect(seen.has(title), title).toBe(false);
    seen.add(title);
    const schema = JSON.stringify(ldBlocks(html));
    expect(title + description + schema).not.toMatch(forbidden);
    expect(schema).not.toContain('Official DUI');
    expect(schema).not.toContain('1-Hour Anger');
    expect(schema).not.toContain('aggregateRating');
  }
  const home = ldBlocks(await (await request.get('/')).text());
  expect(home.some(block => block['@type'] === 'EducationalOrganization' && block['@id'] === 'https://courtordered.me/#organization')).toBe(true);
  expect(home.some(block => block['@type'] === 'WebSite' && block['@id'] === 'https://courtordered.me/#website')).toBe(true);
  const angerHtml = await (await request.get('/courses/anger-management/')).text();
  const anger = ldBlocks(angerHtml);
  const course = anger.find(block => block['@type'] === 'Course');
  expect(course.name).toBe('Anger Management');
  expect(course.offers).toMatchObject({ '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: '4.00', highPrice: '8.00' });
  expect(course.hasCourseInstance.map(item => item.courseWorkload)).toEqual(['PT4H', 'PT8H']);
  expect(anger.some(block => block['@type'] === 'FAQPage' && block.mainEntity.length === 4)).toBe(true);
  expect(angerHtml).toContain('Questions about this course');
  expect(angerHtml).toContain('4 hours = $4, 8 hours = $8');
  const faq = ldBlocks(await (await request.get('/faq/')).text());
  expect(faq.some(block => block['@type'] === 'FAQPage')).toBe(true);
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(robots.headers()['content-type']).toContain('text/plain');
  expect(await robots.text()).toContain('Sitemap: https://courtordered.me/sitemap.xml');
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()['content-type']).toContain('application/xml');
  const xml = await sitemap.text();
  expect(xml).toContain('xhtml:link');
  expect(xml).toContain('hreflang="es"');
  expect(xml).not.toContain('official-dui-dwi-school');
  expect(xml).not.toContain('parenting-education');
  expect(xml).not.toContain('dui-dwi-awareness');
  expect(xml).not.toContain('substance-abuse-education');
  const homeHtml = await (await request.get('/')).text();
  expect(homeHtml).toContain('og:image');
  expect(homeHtml).toContain('https://courtordered.me/og-share.png');
  expect(homeHtml).toContain('twitter:card" content="summary_large_image"');
  expect(homeHtml).toContain('twitter:title');
  expect(homeHtml).toContain('favicon.ico');
  const favicon = await request.get('/favicon.ico');
  expect(favicon.status()).toBe(200);
  const ogImage = await request.get('/og-share.png');
  expect(ogImage.status()).toBe(200);
  expect(xml).toContain('<lastmod>2026-12-28</lastmod>');
  expect(xml).toContain('https://courtordered.me/guides/');
  expect(xml).toContain('https://courtordered.me/es/guias/');
  expect(xml).toContain('https://courtordered.me/guides/how-to-confirm-court-acceptance/');
  expect(xml).toContain('https://courtordered.me/guides/online-anger-management-class-guide/');
  expect(xml).toContain('https://courtordered.me/guides/online-theft-shoplifting-class-guide/');
  expect(xml).toContain('https://courtordered.me/guides/online-conflict-resolution-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-resolucion-de-conflictos/');
  expect(xml).toContain('https://courtordered.me/guides/online-impulse-control-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-control-de-impulsos/');
  expect(xml).toContain('https://courtordered.me/guides/online-victim-impact-awareness-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas/');
  expect(xml).toContain('https://courtordered.me/guides/online-life-skills-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-habilidades-para-la-vida/');
  expect(xml).toContain('https://courtordered.me/guides/online-stress-management-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-manejo-del-estres/');
  expect(xml).toContain('https://courtordered.me/guides/online-effective-communication-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-comunicacion-eficaz/');
  expect(xml).toContain('https://courtordered.me/guides/online-cognitive-thinking-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/');
  expect(xml).toContain('https://courtordered.me/guides/online-emotional-regulation-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-regulacion-emocional/');
  expect(xml).toContain('https://courtordered.me/guides/online-accountability-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/');
  expect(xml).toContain('https://courtordered.me/guides/online-bullying-cyberbullying-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/');
  expect(xml).toContain('https://courtordered.me/guides/online-vandalism-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/');
  expect(xml).toContain('https://courtordered.me/guides/online-gambling-awareness-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/');
  expect(xml).toContain('https://courtordered.me/guides/online-social-media-digital-responsibility-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/');
  expect(xml).toContain('https://courtordered.me/guides/online-truancy-school-attendance-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/');
  expect(xml).toContain('https://courtordered.me/guides/online-child-abuse-prevention-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/');
  expect(xml).toContain('https://courtordered.me/guides/online-e-bike-e-scooter-safety-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/');
  expect(xml).toContain('https://courtordered.me/guides/online-financial-responsibility-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-responsabilidad-financiera/');
  expect(xml).toContain('https://courtordered.me/guides/online-healthy-relationships-boundaries-class-guide/');
  expect(xml).toContain('https://courtordered.me/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/');
  const confirmHtml = await (await request.get('/guides/how-to-confirm-court-acceptance/')).text();
  const confirmLd = ldBlocks(confirmHtml);
  expect(confirmLd.some(block => block['@type'] === 'Article')).toBe(true);
  expect(confirmLd.some(block => block['@type'] === 'FAQPage')).toBe(true);
  expect(confirmHtml).toContain('How to Check If Your Court Accepts an Online Court-Ordered Class');
  const missing = await request.get('/nonexistent-xyz');
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain('noindex');
  const planned = await request.get('/courses/official-dui-dwi-school/');
  expect(planned.status()).toBe(404);
  expect(await planned.text()).toContain('noindex');
  const renamed = await request.get('/courses/dui-dwi-education/');
  expect(renamed.status()).toBe(404);
  expect(await renamed.text()).toContain('noindex');
  const www = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: 3011, method: 'GET', path: '/courses/anger-management/',
      headers: { Host: 'www.courtordered.me' },
    }, response => {
      response.resume();
      resolve({ status: response.statusCode, location: response.headers.location });
    });
    req.on('error', reject);
    req.end();
  });
  expect(www.status).toBe(301);
  expect(www.location).toBe('https://courtordered.me/courses/anger-management/');
});

test('regulated stubs stay not offered and other planned topics say coming soon', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type="search"]').first().fill('E-Bike');
  const bike = page.getByRole('button', { name: /E-Bike & E-Scooter Safety/ });
  await expect(bike).toContainText('Coming soon');
  await bike.click();
  const topic = page.locator('.catalog-topic');
  await expect(page.locator('#topic-title')).toHaveText('E-Bike & E-Scooter Safety');
  await expect(topic.getByText('Coming soon', { exact: true })).toBeVisible();
  await expect(topic.getByText('Not offered yet.')).toHaveCount(0);
  await expect(topic.getByRole('heading', { name: 'Choose your course length' })).toHaveCount(0);
  await expect(topic.getByText('Includes:')).toHaveCount(0);
  await expect(topic.getByText(/before you pay/i)).toHaveCount(0);
  await expect(topic.getByText(/certificate/i)).toHaveCount(0);
  await expect(topic.locator('.enroll-total-price, .duration-card')).toHaveCount(0);

  await page.goto('/es/');
  await page.locator('input[type="search"]').first().fill('E-Bike');
  const bikeEs = page.getByRole('button', { name: /Seguridad en bicicletas y patinetes eléctricos/ });
  await expect(bikeEs).toContainText('Próximamente');
  await bikeEs.click();
  const topicEs = page.locator('.catalog-topic');
  await expect(page.locator('#topic-title')).toHaveText('Seguridad en bicicletas y patinetes eléctricos');
  await expect(topicEs.getByText('Próximamente', { exact: true })).toBeVisible();
  await expect(topicEs.getByText('Aún no se ofrece.')).toHaveCount(0);
  await expect(topicEs.getByText(/certificado/i)).toHaveCount(0);
  await expect(topicEs.getByRole('heading', { name: 'Elige la duración del curso' })).toHaveCount(0);

  await page.goto('/es/#topic=' + encodeURIComponent('DUI / DWI education'));
  const dui = page.locator('.catalog-topic');
  await expect(page.locator('#topic-title')).toHaveText('Educación sobre DUI/DWI');
  await expect(dui.getByText('Aún no se ofrece.', { exact: true })).toHaveCount(1);
  await expect(dui.getByText('Próximamente')).toHaveCount(0);
  await expect(dui.getByText('Por ahora no ofrecemos este tema.')).toBeVisible();
  await expect(dui.getByText(/certificado/i)).toHaveCount(0);
  await page.goto('/#topic=' + encodeURIComponent('Batterer intervention education'));
  await expect(page.locator('#topic-title')).toHaveText('Batterer intervention education');
  await page.goto('/es/#topic=' + encodeURIComponent('Batterer intervention education'));
  await expect(page.locator('#topic-title')).toHaveText('Educación sobre intervención para agresores');
  await expect(page.locator('.catalog-topic').getByText('Aún no se ofrece.', { exact: true })).toHaveCount(1);
});

test('withdrawn DUI awareness says coming soon and anger management stays buyable', async ({ page }) => {
  const catalog = await page.request.get('/api/catalog');
  const courses = await catalog.json();
  expect(courses.find(course => course.id === 'course-dui-awareness-4h')).toMatchObject({ sellable: false, priceCents: 400, hours: 4 });
  expect(courses.find(course => course.id === 'anger-4').sellable).toBe(true);
  expect(courses.some(course => course.id === 'course-victim-impact-4h')).toBe(false);
  expect(courses.some(course => course.id === 'course-ebike-escooter-safety-2h')).toBe(false);
  expect(courses.some(course => course.id === 'course-child-abuse-prevention-2h')).toBe(false);

  await page.goto('/');
  await page.locator('input[type="search"]').first().fill('DUI/DWI Awareness (Education Only)');
  const tile = page.getByRole('button', { name: /DUI\/DWI Awareness \(Education Only\)/ });
  await expect(tile).toContainText('Coming soon');
  await tile.click();
  const topic = page.locator('.catalog-topic');
  await expect(page.locator('#topic-title')).toHaveText('DUI/DWI Awareness (Education Only)');
  await expect(topic.getByText('Coming soon', { exact: true })).toBeVisible();
  await expect(topic.getByText('Not offered yet.')).toHaveCount(0);
  await expect(topic.getByRole('button', { name: /Card, Apple Pay or Google Pay|Enroll with Zelle|Pay with PayPal/ })).toHaveCount(0);
  await expect(topic.locator('.enroll-total-price, .duration-card')).toHaveCount(0);
  await expect(topic.getByText('$4.00')).toHaveCount(0);

  await page.goto('/es/');
  await page.locator('input[type="search"]').first().fill('DUI/DWI');
  const tileEs = page.getByRole('button', { name: /Concientización sobre DUI\/DWI \(solo educación\)/ });
  await expect(tileEs).toContainText('Próximamente');
  await tileEs.click();
  const topicEs = page.locator('.catalog-topic');
  await expect(page.locator('#topic-title')).toHaveText('Concientización sobre DUI/DWI (solo educación)');
  await expect(topicEs.getByText('Próximamente', { exact: true })).toBeVisible();
  await expect(topicEs.getByText('Aún no se ofrece.')).toHaveCount(0);
  await expect(topicEs.getByRole('button', { name: /Tarjeta|Zelle|PayPal/ })).toHaveCount(0);

  await page.goto('/courses/anger-management/');
  await expect(page.locator('#topic-title')).toHaveText('Anger Management');
  await expect(page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Card \+ wallets/ })).toBeVisible();
  await expect(page.getByText('$4.00').first()).toBeVisible();
  await expect(page.getByText('Coming soon', { exact: true })).toHaveCount(0);
});

test('spanish anger topic page has no leftover English course chrome', async ({ page }) => {
  await page.goto('/es/cursos/manejo-de-la-ira/');
  await expect(page.locator('#topic-title')).toHaveText('Manejo de la ira');
  const topic = page.locator('.catalog-topic');
  const text = await topic.innerText();
  expect(text).not.toMatch(/Self-paced/);
  expect(text).not.toMatch(/Includes:/);
  expect(text).not.toMatch(/Downloadable certificate with verification code/);
  expect(text).not.toMatch(/Ability to reprint the certificate anytime/);
  expect(text).not.toMatch(/Practical skills for recognizing triggers/);
  expect(text).toContain('A tu propio ritmo');
  expect(text).toContain('Incluye:');
  expect(text).toContain('Certificado descargable con código de verificación');
  expect(text).toContain('Puedes volver a imprimir el certificado en cualquier momento');
  expect(text).toContain('Este curso cubre habilidades prácticas');
  expect(text).toContain('Preguntas sobre este curso');
  expect(text).toContain('4 horas = $4, 8 horas = $8');
  expect(text).not.toMatch(/Questions about this course/);
  await expect(page.locator('.enroll-info h3')).toHaveText('Manejo de la ira');
  await expect(page.locator('.cat-hero-desc')).toHaveCount(0);
  await expect(page.locator('.enroll-actions')).toContainText('Antes de inscribirte, confirma que tu tribunal acepta el curso específico.');
  await expect(page.getByRole('region', { name: 'Detalles del curso' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Course details' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Saltar al contenido principal' })).toBeFocused();
});

test('topic hash and the language toggle use the sibling URL', async ({ page }) => {
  await page.goto('/#topic=Anger%20Management');
  await expect(page).toHaveURL(/\/courses\/anger-management\/$/);
  await expect(page.locator('#topic-title')).toHaveText('Anger Management');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  await page.getByRole('link', { name: 'Español' }).click();
  await expect(page).toHaveURL(/\/es\/cursos\/manejo-de-la-ira\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('#topic-title')).toHaveText('Manejo de la ira');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/courses\/anger-management\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

test('oops, maintenance, and bilingual 404 pages', async ({ page }) => {
  const [report] = await Promise.all([
    page.waitForResponse(response => response.url().includes('/api/client-error') && response.request().method() === 'POST'),
    page.goto('/?clientError=1'),
  ]);
  expect(report.status()).toBe(202);
  const payload = report.request().postDataJSON();
  expect(payload).toEqual({ code: 'CLIENT_RENDER', route: '/', locale: 'en', refId: payload.refId });
  expect(payload.refId).toMatch(/^[0-9a-f-]{36}$/);
  expect(Object.keys(payload).sort()).toEqual(['code', 'locale', 'refId', 'route']);
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(page.getByText('Our team can use this reference ID to look into it.')).toBeVisible();
  await expect(page.getByText(payload.refId)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeFocused();
  await expect(page.getByRole('link', { name: 'support@courtordered.me' })).toHaveAttribute('href', 'mailto:support@courtordered.me');
  await expect(page.getByRole('link', { name: 'Call 988' })).toHaveAttribute('href', 'tel:988');
  await expect(page.getByRole('link', { name: 'Text 988' })).toHaveAttribute('href', 'sms:988');
  await expect(page.getByRole('link', { name: 'Text 838255' })).toHaveAttribute('href', 'sms:838255');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Reload' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to home' })).toBeVisible();

  const serverError = await page.goto('/__test/error');
  expect(serverError.status()).toBe(500);
  expect(serverError.headers()['cache-control']).toContain('no-store');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  expect(await page.content()).not.toContain('super-secret-value');
  const spanishError = await page.goto('/es/__test/error');
  expect(spanishError.status()).toBe(500);
  await expect(page.getByRole('heading', { name: 'Algo salió mal' })).toBeVisible();

  const missing = await page.goto('/nonexistent-xyz');
  expect(missing.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByRole('heading', { name: "We can't find that page" })).toBeVisible();
  const card = page.locator('.status-root');
  await expect(card.getByRole('link', { name: 'Home' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Browse courses' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'FAQ' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'support@courtordered.me' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Call 988' })).toBeVisible();
  const spanishMissing = await page.goto('/es/pagina-que-no-existe');
  expect(spanishMissing.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'No encontramos esa página' })).toBeVisible();
  await expect(page.locator('.status-root').getByRole('link', { name: 'Explorar cursos' })).toBeVisible();
  await expect(page.locator('.status-root').getByRole('link', { name: 'Preguntas frecuentes' })).toBeVisible();

  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-e2e-maint-'));
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {} }));
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_FILE: path.join(dir, 'db.json'),
      DEMO: 'true',
      MAINTENANCE_MODE: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(output || 'maintenance server did not start')), 15000);
      const onData = chunk => {
        output += chunk;
        if (output.includes('CourtOrdered.me running')) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
    });
    const origin = 'http://127.0.0.1:' + port;
    const health = await page.request.get(origin + '/api/health');
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({ ok: true, maintenance: true });
    const down = await page.goto(origin + '/');
    expect(down.status()).toBe(503);
    expect(down.headers()['retry-after']).toBe('300');
    expect(down.headers()['cache-control']).toContain('no-store');
    await expect(page.getByRole('heading', { name: 'Under maintenance' })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.getByRole('link', { name: 'Call 988' })).toBeVisible();
    const spanishDown = await page.goto(origin + '/es');
    expect(spanishDown.status()).toBe(503);
    await expect(page.getByRole('heading', { name: 'En mantenimiento' })).toBeVisible();
    const api = await page.request.get(origin + '/api/catalog');
    expect(api.status()).toBe(503);
    expect(api.headers()['retry-after']).toBe('300');
    expect(await api.json()).toEqual({ error: 'Service temporarily under maintenance', maintenance: true });
    const robots = await page.request.get(origin + '/robots.txt');
    expect(robots.status()).toBe(200);
  } finally {
    child.kill('SIGTERM');
  }
});

test('bilingual certificates, case numbers, and focus rings', async ({ page }) => {
  await page.goto('/');
  const search = page.locator('input.search-input').first();
  await search.evaluate(el => el.focus({ focusVisible: true }));
  const ring = await search.evaluate(el => {
    const style = getComputedStyle(el);
    return { focusVisible: el.matches(':focus-visible'), shadow: style.boxShadow, outline: style.outlineStyle };
  });
  expect(ring.focusVisible).toBe(true);
  expect(ring.outline).not.toBe('none');
  expect(ring.shadow.replaceAll(' ', '')).toContain('rgb(13,115,119)');

  const email = 'learner@example.com';
  await signIn(page, email);
  await page.getByRole('button', { name: 'Certificates', exact: true }).click();
  const sheet = page.locator('.certificate-printable');
  await expect(sheet.getByText('Certificate of Completion', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Certificado de finalización')).toHaveCount(0);
  await expect(sheet.getByText('Case number')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Anger Management (4h)' })).toBeVisible();

  await page.getByLabel('Case number').fill('<script>');
  await page.getByRole('button', { name: 'Save case number' }).click();
  await expect(page.getByRole('alert')).toContainText('including accented letters');
  await expect(page.getByLabel('Case number')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#case-number-error')).toBeVisible();
  await page.getByLabel('Case number').fill('SAMPLE-2026-0001');
  await page.getByRole('button', { name: 'Save case number' }).click();
  await expect(sheet.getByText('Case number: SAMPLE-2026-0001')).toBeVisible();

  await page.getByRole('link', { name: 'Español' }).click();
  await page.getByRole('button', { name: 'Certificados', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Navegación del portal del cliente' }).locator('[aria-current="page"]')).toContainText('Certificados');
  await expect(page.getByRole('button', { name: 'Manejo de la ira (4 h)' })).toBeVisible();
  await expect(sheet.getByText('Certificado de finalización')).toBeVisible();
  await expect(sheet.getByText('Certificate of Completion')).toBeVisible();
  await expect(sheet.getByText('Número de caso: SAMPLE-2026-0001')).toBeVisible();
  await expect(sheet.getByText('Se certifica que')).toBeVisible();
  await expect(sheet.locator('[lang="es"]').first()).toBeVisible();
  await expect(sheet.locator('[lang="en"]').first()).toBeVisible();
  await expect(page.getByText('Consulta, imprime o guarda tus certificados de finalización.')).toBeVisible();
  await expect(page.getByText(/court-ready|court-approved/i)).toHaveCount(0);

  // On paper a link is only its words, so both lookup addresses are printed.
  const lookupEn = sheet.getByText('CourtOrdered.me/verify', { exact: true });
  const lookupEs = sheet.getByText('CourtOrdered.me/es/verificar', { exact: true });
  await page.emulateMedia({ media: 'print' });
  await expect(lookupEs).toBeVisible();
  await expect(lookupEn).toBeVisible();
  await page.emulateMedia({ media: null });
  const spanishPdf = await page.pdf({ format: 'Letter', printBackground: true });
  expect(spanishPdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1);

  await page.getByRole('link', { name: 'English' }).click();
  await page.getByRole('button', { name: 'Certificates', exact: true }).click();
  await expect(sheet.getByText('Certificate of Completion', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Certificado de finalización')).toHaveCount(0);
  await expect(sheet.getByText('Case number: SAMPLE-2026-0001')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(lookupEn).toBeVisible();
  await expect(lookupEs).toHaveCount(0);
  await page.emulateMedia({ media: null });
  const englishPdf = await page.pdf({ format: 'Letter', printBackground: true });
  expect(englishPdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1);

  await page.getByRole('link', { name: 'Verify', exact: true }).click();
  await page.getByLabel('Certificate ID').fill('cert-refund');
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.locator('.certificate-printable').getByText('Ada Learner')).toBeVisible();
  await expect(sheet.getByText('Verify this certificate · CourtOrdered.me/verify')).toBeVisible();
  await expect(page.getByText('SAMPLE-2026-0001')).toHaveCount(0);
  await expect(page.getByText('Case number')).toHaveCount(0);

  await page.getByRole('button', { name: 'Certificates', exact: true }).click();
  await page.getByLabel('Case number').fill('   ');
  await page.getByRole('button', { name: 'Save case number' }).click();
  await expect(sheet.getByText('Case number:')).toHaveCount(0);
});

function sampleRevision() {
  const quiz = [
    { question: 'One?', options: ['A', 'B', 'C'], correct: 0 },
    { question: 'Two?', options: ['A', 'B', 'C'], correct: 1 },
    { question: 'Three?', options: ['A', 'B', 'C'], correct: 2 },
  ];
  const esQuiz = quiz.map(item => ({ question: 'Pregunta ' + item.question, options: ['A', 'B', 'C'] }));
  const lesson = {
    title: 'Pause and plan',
    text: 'Read the sample lesson before the checkpoint.',
    narrationScript: 'Listen to the sample lesson.',
    question: 'Ready?',
    options: ['No', 'Yes'],
    correct: 1,
    minutes: 60,
    quiz,
    es: {
      title: 'Pausa y plan',
      text: 'Lee la leccion de ejemplo antes del control.',
      narrationScript: 'Escucha la leccion de ejemplo.',
      question: 'Listo?',
      options: ['No', 'Si'],
      quiz: esQuiz,
    },
  };
  return {
    id: 'course-sample-hour',
    title: 'Sample Skills Hour',
    titleEs: 'Hora de habilidades de ejemplo',
    category: 'Anger Management',
    hours: 1,
    lessons: [lesson],
  };
}

test('a saved course revision stays saved when the admin list cannot refresh', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const account = page.getByText(/Hi, /);
  if (await account.isVisible().catch(() => false)) {
    await account.click();
    await page.getByRole('button', { name: 'Sign out' }).click();
  }
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('input[name="email"]').fill('admin@example.com');
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form.card').getByRole('button', { name: 'Sign in' }).click();
  const library = page.getByRole('button', { name: 'Library' });
  const limited = page.getByText('Try again in one minute');
  await expect(library.or(limited)).toBeVisible();
  if (await limited.isVisible()) {
    await page.waitForTimeout(61_000);
    await page.locator('form.card').getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(library).toBeVisible();
  const draft = sampleRevision();
  const imported = await page.request.post('/api/admin/course/import', { data: { courses: [draft] } });
  expect(imported.ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('button', { name: 'Course Manager' }).click();
  const file = path.join(os.tmpdir(), 'co-e2e-revision.json');
  const revised = sampleRevision();
  revised.lessons[0].text = 'Updated sample reading for review.';
  fs.writeFileSync(file, JSON.stringify({ originalCourseId: draft.id, course: revised }));
  await page.locator('input[type="file"]').nth(1).setInputFiles(file);
  await expect(page.getByRole('heading', { name: 'Review course revisions' })).toBeVisible();
  await expect(page.getByText('These lessons stay pending until you approve them.')).toBeVisible();
  await page.route('**/api/admin', route => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'GET' && url.pathname === '/api/admin') {
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'temporarily unavailable' }) });
    }
    return route.continue();
  });
  await page.getByRole('button', { name: 'Apply revisions' }).click();
  await expect(page.getByText('Saved. The admin is refreshing; reload in a minute.')).toBeVisible();
  await page.unroute('**/api/admin');
  await page.reload();
  await page.getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('button', { name: 'Course Manager' }).click();
  await expect(page.getByText('Sample Skills Hour').first()).toBeVisible();
  await expect(page.getByText('Pending revision').first()).toBeVisible();
  const approve = page.getByRole('button', { name: /Approve revision/ });
  await expect(approve).toBeVisible();
  const approveBox = await approve.boundingBox();
  expect(approveBox.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByText(/court-ready|court-approved|official/i)).toHaveCount(0);
});

function revisionLesson(n) {
  const quiz = (prefix, yes) => [1, 2, 3].map(index => ({
    question: `${prefix} ${n}.${index}?`,
    options: ['No', yes],
    correct: 1,
  }));
  return {
    title: `Pause ${n}`,
    text: `Reading ${n}`,
    narrationScript: `Narration ${n}`,
    question: `Ready ${n}?`,
    options: ['No', 'Yes'],
    correct: 1,
    minutes: 60,
    quiz: quiz('Check', 'Yes'),
    es: {
      title: `Pausa ${n}`,
      text: `Lectura ${n}`,
      narrationScript: `Narracion ${n}`,
      question: `Listo ${n}?`,
      options: ['No', 'Si'],
      correct: 1,
      quiz: quiz('Control', 'Si'),
    },
  };
}

test('admin home lists course summaries and a saved revision survives a failed refresh', async ({ page }) => {
  test.setTimeout(180_000);
  const savedEnglish = 'Saved. The admin is refreshing; reload in a minute.';
  const savedSpanish = 'Guardado. El panel de administración se está actualizando; vuelve a cargar en un minuto.';
  const anon = await page.request.get('/api/admin/course/anger-4');
  expect(anon.status()).toBe(401);

  await signInWhenReady(page, 'admin@example.com');
  const home = await page.request.get('/api/admin');
  expect(home.ok()).toBeTruthy();
  const listed = await home.json();
  const summary = listed.courses.find(course => course.id === 'anger-4');
  expect(summary).toMatchObject({ title: 'Anger Management', hours: 4, lessonCount: 4, published: true, priceCents: 400 });
  expect(summary.lessons).toBeUndefined();
  expect(JSON.stringify(listed)).not.toContain('Read this lesson before the checkpoint.');
  const full = await page.request.get('/api/admin/course/anger-4');
  expect(full.ok()).toBeTruthy();
  expect((await full.json()).lessons[0].text).toContain('Read this lesson before the checkpoint.');
  expect((await page.request.get('/api/admin/course/missing-course')).status()).toBe(404);

  let blockRefresh = false;
  const blockAdminList = async route => {
    if (blockRefresh && route.request().method() === 'GET') {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Storage temporarily unavailable' }),
      });
      return;
    }
    await route.continue();
  };
  await page.route(/\/api\/admin(?:\?|$)/, blockAdminList);
  await page.route(/\/api\/admin\/support(?:\?|$)/, blockAdminList);

  await page.getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('button', { name: 'Course Manager' }).click();
  const angerRow = page.locator('tr', { hasText: '4 lessons' });
  await expect(angerRow).toContainText('Anger Management');
  await angerRow.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('dialog').getByText('Read this lesson before the checkpoint.').first()).toBeVisible();
  await page.getByRole('button', { name: 'Close Preview' }).click();

  const draft = {
    id: 'course-anger-revision',
    title: 'Anger Management',
    titleEs: angerTitleEs,
    category: 'Anger Management',
    hours: 4,
    lessons: [1, 2, 3, 4].map(revisionLesson),
  };
  await page.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'revision.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([draft])),
  });
  await expect(page.getByRole('heading', { name: 'Review course revisions' })).toBeVisible();
  blockRefresh = true;
  await page.getByRole('button', { name: 'Apply revisions' }).click();
  await expect(page.getByRole('status')).toContainText(savedEnglish);
  await expect(page.getByRole('button', { name: 'Apply revisions' })).toHaveCount(0);
  await expect(page.getByText('The service is temporarily unavailable')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByText(/official|court-ready|court-approved/i)).toHaveCount(0);
  const revised = await page.request.get('/api/admin/course/anger-4');
  expect(revised.ok()).toBeTruthy();
  expect((await revised.json()).lessons[0].title).toBe('Pause and plan');

  await page.locator('.admin-topbar').getByRole('button', { name: 'Español' }).click();
  await expect(page.getByRole('status')).toContainText(savedSpanish);
  await expect(page.getByText('4 lecciones').first()).toBeVisible();
  await page.locator('.admin-topbar').getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('status')).toContainText(savedEnglish);

  await page.getByRole('button', { name: 'Lesson Editor' }).click();
  await expect(page.getByText('Pause and plan').first()).toBeVisible();

  if (process.env.ADMIN_UI_SHOTS === '1') {
    const dir = '/opt/cursor/artifacts';
    fs.mkdirSync(dir, { recursive: true });
    const shot = async name => {
      await page.getByRole('status').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(dir, name) });
    };
    await page.getByRole('button', { name: 'Course Manager' }).click();
    await expect(page.getByRole('status')).toContainText(savedEnglish);
    await shot('admin-saved-desktop-en.png');
    await page.locator('.admin-topbar').getByRole('button', { name: 'Español' }).click();
    await expect(page.getByRole('status')).toContainText(savedSpanish);
    await shot('admin-saved-desktop-es.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('admin-saved-phone-es.png');
    await page.locator('.admin-topbar').getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('status')).toContainText(savedEnglish);
    await shot('admin-saved-phone-en.png');
  }
});

test('publish, unpublish, and edit from course summaries keep the lessons', async ({ page }) => {
  test.setTimeout(180_000);
  await signInWhenReady(page, 'admin@example.com');
  const before = await (await page.request.get('/api/admin/course/anger-8')).json();
  expect(before.lessons).toHaveLength(8);
  const lessonText = before.lessons[0].text;

  await page.getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('button', { name: 'Course Manager' }).click();
  const row = page.locator('tr', { hasText: '8 lessons' });
  await row.getByRole('button', { name: 'Unpublish', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Publish', exact: true })).toBeEnabled();
  let saved = await (await page.request.get('/api/admin/course/anger-8')).json();
  expect(saved.published).toBe(false);
  expect(saved.lessons).toHaveLength(8);
  expect(saved.lessons[0].text).toBe(lessonText);
  expect(saved.lessonCount).toBeUndefined();

  await row.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Unpublish', exact: true })).toBeEnabled();
  saved = await (await page.request.get('/api/admin/course/anger-8')).json();
  expect(saved.published).toBe(true);
  expect(saved.lessons).toHaveLength(8);
  expect(saved.lessons[0].text).toBe(lessonText);

  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Course' })).toBeVisible();
  await page.getByRole('button', { name: 'Save Course' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Course' })).toHaveCount(0);
  saved = await (await page.request.get('/api/admin/course/anger-8')).json();
  expect(saved.published).toBe(true);
  expect(saved.lessons).toHaveLength(8);
  expect(saved.lessons[0].text).toBe(lessonText);
  expect(saved.lessonCount).toBeUndefined();
  expect(saved.hasSpanishLessons).toBeUndefined();

  const dropped = await page.request.post('/api/admin/course', {
    data: { id: 'anger-8', title: 'Anger Management', hours: 8, published: false, lessons: [], lessonCount: 8 },
  });
  expect(dropped.status()).toBe(409);
  expect((await dropped.json()).error).toBe('Refusing to drop live course lessons');
  const still = await (await page.request.get('/api/admin/course/anger-8')).json();
  expect(still.lessons).toHaveLength(8);
  expect(still.lessons[0].text).toBe(lessonText);
  expect(still.published).toBe(true);
});

test('checkout asks for the issuing state, and a blocked state hides payment', async ({ page }) => {
  await signIn(page, 'state-buyer@example.com');
  await openAnger(page);
  await page.getByRole('button', { name: /4 hours/ }).click();
  await page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' }).click();
  await expect(page.getByRole('heading', { name: 'Client information & court acceptance' })).toBeVisible();
  await expect(page.getByText('Add the state where your court order was issued before you continue.')).toBeVisible();
  const statePicker = page.getByLabel('State where your court order was issued');
  const county = page.getByLabel('County (optional)');
  await expect(statePicker).toBeVisible();
  await expect(page.locator('input[name="state"]')).toHaveCount(0);
  await expect(page.getByLabel('Court state')).toHaveCount(0);
  await expect(page.getByLabel('Court city')).toBeVisible();
  await expect(page.getByLabel('County (optional)')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await statePicker.boundingBox();
  const countyBox = await county.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(countyBox.height).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 1280, height: 900 });

  const missing = await page.request.post('/api/buy', {
    data: {
      id: 'anger-8', method: 'stripe',
      acceptance: { confirmed: true, legalName: 'Sam Buyer', city: 'Austin', state: 'TX', authority: 'County probation', date: '2026-12-01' },
    },
  });
  expect(missing.status()).toBe(400);
  expect((await missing.json()).error).toBe('court_order_state_required');

  await page.goto('/es/cursos/manejo-de-la-ira/');
  await page.getByRole('button', { name: /4 horas/ }).click();
  await page.getByRole('button', { name: 'Tarjeta, Apple Pay o Google Pay' }).click();
  await expect(page.getByText('Indica el estado donde se emitió tu orden judicial antes de continuar.')).toBeVisible();
  await expect(page.getByLabel('Estado donde se emitió tu orden judicial')).toBeVisible();
  await expect(page.locator('input[name="state"]')).toHaveCount(0);
  await expect(page.getByLabel('Estado del tribunal')).toHaveCount(0);
  await expect(page.getByLabel('Ciudad del tribunal')).toBeVisible();
  await expect(page.getByLabel('Condado (opcional)')).toBeVisible();

  await page.getByText('Hola, Sam!').click();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await signIn(page, 'admin@example.com');
  const saved = await page.request.post('/api/admin/course-state-rules', {
    data: { courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'Sample internal note' },
  });
  expect(saved.ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('button', { name: 'Course availability' }).click();
  const remove = page.getByRole('button', { name: 'Remove' });
  await expect(remove).toBeVisible();
  const removeBox = await remove.boundingBox();
  expect(removeBox.height).toBeGreaterThanOrEqual(44);
  expect(removeBox.width).toBeGreaterThanOrEqual(44);
  for (const name of ['Course id', 'State', 'Status', 'Internal note (customers never see this)']) {
    const box = await page.getByLabel(name).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const saveBox = await page.getByRole('button', { name: 'Save rule' }).boundingBox();
  expect(saveBox.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('button', { name: /Exit Admin/ }).click();
  await page.getByText('Hi, Ari!').click();
  await page.getByRole('button', { name: 'Sign out' }).click();

  await page.goto('/courses/anger-management/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('input[name="email"]').fill('state-texas@example.com');
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form.card').getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: /Anger Management/ }).first().click();
  await expect(page.getByText("This course isn't available for orders from Texas.")).toBeVisible();
  await expect(page.getByRole('button', { name: /4 hours/ })).toHaveAccessibleName(/This course isn't available for orders from Texas/);
  await expect(page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' })).toHaveCount(0);
  await page.getByRole('button', { name: /8 hours/ }).click();
  await page.getByRole('button', { name: 'Card, Apple Pay or Google Pay' }).click();
  await expect(page.getByLabel('State where your court order was issued')).toHaveValue('TX');
  await expect(page.getByLabel('County (optional)')).toHaveValue('Travis');
  await expect(page.getByText('Add the state where your court order was issued before you continue.')).toHaveCount(0);

  const availability = await (await page.request.get('/api/course-availability')).json();
  expect(availability.blockedCourseIds).toContain('anger-4');
  expect(JSON.stringify(availability)).not.toContain('Sample internal note');
  const blocked = await page.request.post('/api/buy', {
    data: {
      id: 'anger-4', method: 'stripe',
      acceptance: { confirmed: true, legalName: 'Tess Texas', city: 'Austin', state: 'TX', authority: 'County probation', date: '2026-12-01' },
      courtOrder: { state: 'TX', county: 'Travis' },
    },
  });
  expect(blocked.status()).toBe(403);
  expect((await blocked.json()).error).toBe('course_state_blocked');

  await page.goto('/es/cursos/manejo-de-la-ira/');
  await page.getByRole('button', { name: /4 horas/ }).click();
  await expect(page.getByText('Este curso no está disponible para órdenes de Texas.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tarjeta, Apple Pay o Google Pay' })).toHaveCount(0);
});

test('a cancelled court-order block hides pay instructions and a pending order does not', async ({ page }) => {
  const en = "This order was cancelled because this course isn't available for orders from Texas. Please don't send a payment. If you already sent one, we'll refund it.";
  const es = 'Este pedido fue cancelado porque este curso no está disponible para órdenes de Texas. No envíes ningún pago. Si ya lo enviaste, te lo reembolsaremos.';
  await signIn(page, 'state-buyer@example.com');
  await page.goto('/?order=state-pending');
  await expect(page.getByRole('heading', { name: 'Finish payment in your banking app' })).toBeVisible();
  await expect(page.getByText('Awaiting payment').first()).toBeVisible();
  await expect(page.getByText('payee@example.com').first()).toBeVisible();
  await expect(page.getByText(en)).toHaveCount(0);
  await page.goto('/?order=state-cancelled');
  await expect(page.getByText(en)).toBeVisible();
  await expect(page.getByText('Awaiting payment')).toHaveCount(0);
  await expect(page.getByText('Finish payment in your banking app')).toHaveCount(0);
  await expect(page.getByText('Balance due')).toHaveCount(0);
  await expect(page.getByText('payee@example.com')).toHaveCount(0);
  await expect(page.getByText('ORDER9')).toHaveCount(0);
  await expect(page.getByText('$3.60')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check payment status' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open checkout' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Library' }).click();
  const cancelledCard = page.locator('.card', { hasText: en });
  await expect(cancelledCard).toBeVisible();
  await expect(cancelledCard.getByText('Balance due')).toHaveCount(0);
  await expect(cancelledCard.getByRole('button', { name: 'Check payment status' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check payment status' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Client portal navigation' }).getByRole('button', { name: 'Billing information' }).click();
  const cancelledBill = page.locator('tr', { hasText: en });
  await expect(cancelledBill).toBeVisible();
  await expect(cancelledBill.getByRole('button', { name: 'Open checkout' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open checkout' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText(en)).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/es/?order=state-cancelled');
  await expect(page.getByText(es)).toBeVisible();
  await expect(page.getByText('En espera del pago')).toHaveCount(0);
  await expect(page.getByText('Finaliza el pago en la aplicación de tu banco')).toHaveCount(0);
  await expect(page.getByText('payee@example.com')).toHaveCount(0);
});

test('homepage trust cues, duration arrows, and skip link work in English and Spanish', async ({ page }) => {
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
    const trust = page.locator('.trust-strip');
    await expect(trust.getByText('100% veteran-owned', { exact: true })).toBeVisible();
    await expect(trust.getByText('We employ people who know these requirements firsthand.')).toBeVisible();
    await expect(trust.getByText('We donate a portion of profits to legal defense for people in need.')).toBeVisible();
    await expect(page.locator('.trust-refund')).toContainText('within 30 days of receiving the rejection');
    await expect(page.locator('.trust-refund')).toContainText('Staff review the request and refund approved requests in full');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.goto('/courses/anger-management/');
    await expect(page.locator('#hour-match-prompt')).toHaveText('Select the exact number of hours listed on your court order or referral before checking out.');
    await expect(page.getByText('Select the exact number of hours listed on your court order or referral before checking out.')).toHaveCount(2);
    if (width <= 720) {
      await expect(page.getByRole('button', { name: 'Scroll course lengths left' })).toBeHidden();
      await expect(page.locator('.duration-track')).toHaveCSS('overflow-x', 'visible');
      await expect(page.locator('.duration-card')).toHaveCount(2);
      await expect(page.getByRole('button', { name: /4 hours/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /8 hours/ })).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: 'Scroll course lengths left' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Scroll course lengths right' })).toBeVisible();
      await expect(page.locator('.duration-track')).toHaveCSS('overflow-x', 'auto');
    }
    await page.goto('/es/');
    await expect(page.getByRole('link', { name: 'Saltar al contenido principal' })).toBeVisible();
    await expect(page.locator('.trust-strip').getByText('100% propiedad de veteranos', { exact: true })).toBeVisible();
    await expect(page.locator('.trust-refund')).toContainText('30 días');
  }
});

test('homepage recommends at least four available classes without custom covers', async ({ page }) => {
  const topics = ['Life Skills', 'Stress Management', 'Impulse Control', 'Anger Management', 'Victim Impact Awareness'];
  const courses = await (await page.request.get('/api/catalog')).json();
  const base = courses.find(course => course.id === 'anger-4');
  expect(base.sellable).toBe(true);
  const fixture = topics.map((category, i) => ({
    ...base, id: 'recommended-' + i, title: category + ' 4 hours', category, demo: false,
  }));
  const entries = [
    ...fixture,
    { ...fixture[0], id: 'second-length', hours: 8 },
    { ...fixture[0], id: 'future', category: 'Future topic', sellable: false },
    { ...fixture[0], id: 'preview', title: 'Demo only', demo: true },
  ];
  // The homepage embeds the catalog and normally skips the API request.
  await page.route('**/api/catalog*', route => route.fulfill({ json: entries }));
  await page.route('/', async route => {
    const response = await route.fetch();
    const html = await response.text();
    const body = html.replace(/(<script\b[^>]*\bid=["']initial-catalog["'][^>]*>)[\s\S]*?(<\/script>)/i,
      (_, open, close) => open + JSON.stringify(entries) + close);
    await route.fulfill({ response, body });
  });
  await page.goto('/');
  const cards = page.locator('.shelf-scroll .design-cover-button');
  await expect(cards).toHaveCount(topics.length);
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (let i = 0; i < 4; i++) {
      await cards.nth(i).focus();
      await expect(cards.nth(i)).toBeInViewport();
    }
    expect((await cards.locator('.course-card-title').allTextContents()).sort()).toEqual([...topics].sort());
  }
});

test('a recommended course card is fully in view when the keyboard reaches it', async ({ page }) => {
  const base = (await (await page.request.get('/api/catalog')).json()).find(course => course.id === 'anger-4');
  const topics = ['Life Skills', 'Stress Management', 'Impulse Control', 'Anger Management', 'Victim Impact Awareness', 'Conflict Resolution', 'Effective Communication'];
  const entries = topics.map((category, i) => ({ ...base, id: 'focus-' + i, title: category + ' 4 hours', category, demo: false }));
  await page.route('**/api/catalog*', route => route.fulfill({ json: entries }));
  await page.route(/^http:\/\/[^/]+\/(es\/)?$/, async route => {
    const response = await route.fetch();
    const html = await response.text();
    const body = html.replace(/(<script\b[^>]*\bid=["']initial-catalog["'][^>]*>)[\s\S]*?(<\/script>)/i,
      (_, open, close) => open + JSON.stringify(entries) + close);
    await route.fulfill({ response, body });
  });
  const focusedCard = () => page.evaluate(() => {
    const card = document.activeElement;
    const shelf = card.closest('.shelf-scroll');
    if (!shelf) return { index: -1, visible: 0 };
    const a = card.getBoundingClientRect();
    const b = shelf.getBoundingClientRect();
    const seen = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0);
    return { index: [...shelf.children].indexOf(card), visible: seen / a.width };
  });
  const expectInView = async (index, label) => {
    await expect.poll(async () => {
      const card = await focusedCard();
      return card.index === index && card.visible > 0.98;
    }, { message: label, timeout: 5_000 }).toBe(true);
  };
  for (const path of ['/', '/es/']) {
    for (const width of [320, 390, 640, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const cards = page.locator('.shelf-scroll .design-cover-button');
      await expect(cards).toHaveCount(topics.length);
      await cards.first().focus();
      for (let i = 0; i < topics.length; i++) {
        await expectInView(i, `${path} ${width}px Tab, card ${i + 1}`);
        if (i < topics.length - 1) await page.keyboard.press('Tab');
      }
      for (let i = topics.length - 2; i >= 0; i--) {
        await page.keyboard.press('Shift+Tab');
        await expectInView(i, `${path} ${width}px Shift+Tab, card ${i + 1}`);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} ${width}px`).toBe(0);
      // Without keyboard focus a card still settles at the left edge after a swipe.
      const offset = await page.evaluate(async () => {
        document.activeElement.blur();
        const shelf = document.querySelector('.shelf-scroll');
        const edge = () => Math.min(...[...shelf.children].map(card => Math.abs(card.getBoundingClientRect().left - shelf.getBoundingClientRect().left)));
        shelf.scrollTo({ left: Math.round(shelf.children[0].getBoundingClientRect().width * 0.7), behavior: 'instant' });
        await new Promise(resolve => setTimeout(resolve, 300));
        return edge();
      });
      expect(offset, `${path} ${width}px resting card`).toBeLessThan(3);
    }
  }
});

test('guides hub links to courses and a guide opens the matching class', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Guides' }).click();
  await expect(page).toHaveURL(/\/guides\/$/);
  await expect(page.getByRole('heading', { name: 'Guides for online court-ordered classes' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'How to Check If Your Court Accepts an Online Court-Ordered Class' })).toBeVisible();
  await page.getByRole('link', { name: 'Online Court-Ordered Anger Management Class: How Hours, Pricing & Certificates Work' }).click();
  await expect(page).toHaveURL(/\/guides\/online-anger-management-class-guide\/$/);
  await expect(page.locator('main#main-content')).toHaveCount(1);
  await page.getByRole('link', { name: 'View the Anger Management course' }).click();
  await expect(page).toHaveURL(/\/courses\/anger-management\/$/);
  await expect(page.locator('#topic-title')).toHaveText('Anger Management');
  await page.getByRole('link', { name: 'Before you enroll: read our guide' }).click();
  await expect(page).toHaveURL(/\/guides\/online-anger-management-class-guide\/$/);
  await page.goto('/es/guias/');
  await expect(page.getByRole('heading', { name: 'Guías de clases judiciales en línea' })).toBeVisible();
  await page.goto('/guides/online-theft-shoplifting-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Theft & Shoplifting Awareness course' })).toHaveAttribute('href', '/courses/theft-and-shoplifting-awareness/');
  await page.goto('/guides/');
  await expect(page.getByRole('link', { name: 'Conflict Resolution course' })).toHaveAttribute('href', '/courses/conflict-resolution/');
  await expect(page.getByRole('link', { name: 'Impulse Control course' })).toHaveAttribute('href', '/courses/impulse-control/');
  await expect(page.getByRole('link', { name: 'Victim Impact Awareness course' })).toHaveAttribute('href', '/courses/victim-impact-awareness/');
  await expect(page.getByRole('link', { name: 'Life Skills course' })).toHaveAttribute('href', '/courses/life-skills/');
  await expect(page.getByRole('link', { name: 'Stress Management course' })).toHaveAttribute('href', '/courses/stress-management/');
  await expect(page.getByRole('link', { name: 'Effective Communication course' })).toHaveAttribute('href', '/courses/effective-communication/');
  await expect(page.getByRole('link', { name: 'Cognitive Thinking & Decision Making course' })).toHaveAttribute('href', '/courses/cognitive-thinking-and-decision-making/');
  await expect(page.getByRole('link', { name: 'Emotional Regulation course' })).toHaveAttribute('href', '/courses/emotional-regulation/');
  await expect(page.getByRole('link', { name: 'Accountability & Responsible Choices course' })).toHaveAttribute('href', '/courses/accountability-and-responsible-choices/');
  await expect(page.getByRole('link', { name: 'Bullying & Cyberbullying Prevention course' })).toHaveAttribute('href', '/courses/bullying-and-cyberbullying-prevention/');
  await expect(page.getByRole('link', { name: 'Vandalism & Property Responsibility course' })).toHaveAttribute('href', '/courses/vandalism-and-property-responsibility/');
  await expect(page.getByRole('link', { name: 'Gambling Awareness course' })).toHaveAttribute('href', '/courses/gambling-awareness/');
  await expect(page.getByRole('link', { name: 'Social Media & Digital Responsibility course' })).toHaveAttribute('href', '/courses/social-media-and-digital-responsibility/');
  await expect(page.getByRole('link', { name: 'Truancy & School Attendance course' })).toHaveAttribute('href', '/courses/truancy-and-school-attendance/');
  await expect(page.getByRole('link', { name: 'Child Abuse Prevention & Awareness course' })).toHaveAttribute('href', '/courses/child-abuse-prevention-and-awareness/');
  await expect(page.getByRole('link', { name: 'E-Bike & E-Scooter Safety course' })).toHaveAttribute('href', '/courses/e-bike-and-e-scooter-safety/');
  await expect(page.getByRole('link', { name: 'Financial Responsibility course' })).toHaveAttribute('href', '/courses/financial-responsibility/');
  await expect(page.getByRole('link', { name: 'Healthy Relationships & Boundaries course' })).toHaveAttribute('href', '/courses/healthy-relationships-and-boundaries/');
  await page.getByRole('link', { name: 'Online Conflict Resolution Class: How Hours, Pricing & Certificates Work' }).click();
  await expect(page).toHaveURL(/\/guides\/online-conflict-resolution-class-guide\/$/);
  await expect(page.locator('main#main-content')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'View the Conflict Resolution course' })).toHaveAttribute('href', '/courses/conflict-resolution/');
  await page.goto('/guides/online-impulse-control-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Impulse Control course' })).toHaveAttribute('href', '/courses/impulse-control/');
  await page.goto('/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas/');
  await expect(page.getByRole('heading', { name: 'Clase de concientización sobre el impacto en las víctimas en línea: horas, precio y certificados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver el curso de concientización sobre el impacto en las víctimas' })).toHaveAttribute('href', '/es/cursos/concientizacion-sobre-el-impacto-en-las-victimas/');
  await page.goto('/courses/anger-management/');
  await expect(page.getByRole('link', { name: 'Before you enroll: read our guide' })).toHaveAttribute('href', '/guides/online-anger-management-class-guide/');
  await page.goto('/guides/how-to-confirm-court-acceptance/');
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
  await page.goto('/guides/online-victim-impact-awareness-class-guide/');
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
  await page.goto('/guides/online-life-skills-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Life Skills course' })).toHaveAttribute('href', '/courses/life-skills/');
  await page.goto('/guides/online-stress-management-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Stress Management course' })).toHaveAttribute('href', '/courses/stress-management/');
  await page.goto('/guides/online-effective-communication-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Effective Communication course' })).toHaveAttribute('href', '/courses/effective-communication/');
  await page.goto('/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/');
  await expect(page.getByRole('heading', { name: 'Clase de pensamiento y toma de decisiones en línea: horas, precio y certificados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver el curso de pensamiento y toma de decisiones' })).toHaveAttribute('href', '/es/cursos/pensamiento-y-toma-de-decisiones/');
  await page.goto('/guides/online-life-skills-class-guide/');
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
  await page.goto('/guides/online-emotional-regulation-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Emotional Regulation course' })).toHaveAttribute('href', '/courses/emotional-regulation/');
  await page.goto('/guides/online-accountability-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Accountability & Responsible Choices course' })).toHaveAttribute('href', '/courses/accountability-and-responsible-choices/');
  await page.goto('/guides/online-bullying-cyberbullying-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Bullying & Cyberbullying Prevention course' })).toHaveAttribute('href', '/courses/bullying-and-cyberbullying-prevention/');
  await page.goto('/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/');
  await expect(page.getByRole('heading', { name: 'Clase de vandalismo y cuidado de la propiedad en línea: horas, precio y certificados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver el curso de vandalismo y cuidado de la propiedad' })).toHaveAttribute('href', '/es/cursos/vandalismo-y-cuidado-de-la-propiedad/');
  await page.goto('/guides/online-vandalism-class-guide/');
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
  await page.goto('/guides/online-gambling-awareness-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Gambling Awareness course' })).toHaveAttribute('href', '/courses/gambling-awareness/');
  await page.goto('/guides/online-social-media-digital-responsibility-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Social Media & Digital Responsibility course' })).toHaveAttribute('href', '/courses/social-media-and-digital-responsibility/');
  await page.goto('/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/');
  await expect(page.getByRole('heading', { name: 'Clase de ausentismo y asistencia escolar en línea: horas, precio y certificados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver el curso de ausentismo y asistencia escolar' })).toHaveAttribute('href', '/es/cursos/ausentismo-y-asistencia-escolar/');
  await page.goto('/guides/online-truancy-school-attendance-class-guide/');
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
  await page.goto('/guides/online-child-abuse-prevention-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Child Abuse Prevention & Awareness course' })).toHaveAttribute('href', '/courses/child-abuse-prevention-and-awareness/');
  await page.goto('/guides/online-e-bike-e-scooter-safety-class-guide/');
  await expect(page.getByRole('link', { name: 'View the E-Bike & E-Scooter Safety course' })).toHaveAttribute('href', '/courses/e-bike-and-e-scooter-safety/');
  await page.goto('/guides/online-financial-responsibility-class-guide/');
  await expect(page.getByRole('link', { name: 'View the Financial Responsibility course' })).toHaveAttribute('href', '/courses/financial-responsibility/');
  await page.goto('/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/');
  await expect(page.getByRole('heading', { name: 'Clase de relaciones saludables y límites en línea: horas, precio y certificados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver el curso de relaciones saludables y límites' })).toHaveAttribute('href', '/es/cursos/relaciones-saludables-y-limites/');
  await page.goto('/guides/online-healthy-relationships-boundaries-class-guide/');
  await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
});

test('the certificate lookup keeps the visitor in their language', async ({ page }) => {
  await page.goto('/es/');
  const link = page.getByRole('link', { name: 'Verificar', exact: true });
  await expect(link).toHaveAttribute('href', '/es/verificar/');
  await link.click();
  await expect(page).toHaveURL(/\/es\/verificar\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { level: 1, name: 'Verificar certificado' })).toBeVisible();

  await page.getByLabel('ID del certificado').fill('cert-refund');
  await page.getByRole('link', { name: 'English', exact: true }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3011\/verify\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Verify certificate' })).toBeVisible();
  await expect(page.getByLabel('Certificate ID')).toHaveValue('cert-refund');
  await page.getByRole('link', { name: 'Español', exact: true }).click();
  await expect(page).toHaveURL(/\/es\/verificar\/$/);
  await page.getByRole('button', { name: 'Verificar', exact: true }).click();
  await expect(page.locator('.certificate-printable').getByText('Ada Learner')).toBeVisible();

  await page.goto('/?verify=cert-refund');
  await expect(page.locator('.certificate-printable').getByText('Ada Learner')).toBeVisible();
  await page.getByRole('link', { name: 'Español', exact: true }).click();
  await expect(page).toHaveURL(/\/es\/\?verify=cert-refund$/);
  await expect(page.locator('.certificate-printable').getByText('Ada Learner')).toBeVisible();
  await page.goBack();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.certificate-printable').getByText('Ada Learner')).toBeVisible();

  await page.goto('/es/verificar/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { level: 1, name: 'Verificar certificado' })).toBeVisible();
  await page.goto('/');
  await page.getByRole('link', { name: 'Verify', exact: true }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3011\/verify\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Verify certificate' })).toBeVisible();
});

test('a Spanish visitor can reset a password in Spanish', async ({ page }) => {
  const sent = [];
  const asked = [];
  await page.route('**/api/password/forgot', route => { asked.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, message: 'ok', resetPath: '/reset-password?token=' + 'ab'.repeat(32) } }); });
  await page.route('**/api/password/reset', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, message: 'Your password was updated. Sign in with your new password.' } }); });
  await page.goto('/es/');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).click();
  await expect(page).toHaveURL(/\/es\/olvide-mi-contrasena$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Restablece tu contraseña' })).toBeVisible();
  await page.getByRole('link', { name: 'English', exact: true }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeVisible();
  await page.getByRole('link', { name: 'Español', exact: true }).click();
  await page.locator('input[name="email"]').fill('nobody@example.com');
  await page.getByRole('button', { name: 'Enviar enlace' }).click();
  await expect(page).toHaveURL(/\/es\/restablecer-contrasena\?token=(ab){32}$/);
  expect(asked).toEqual([{ email: 'nobody@example.com', locale: 'es' }]);

  await page.goto('/reset-password?token=' + 'cd'.repeat(32));
  await page.getByRole('link', { name: 'Español', exact: true }).click();
  await expect(page).toHaveURL(/\/es\/restablecer-contrasena\?token=(cd){32}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Elige una contraseña nueva' })).toBeVisible();
  await page.locator('input[name="password"]').fill('made-up-pass-1');
  await page.locator('input[name="confirm"]').fill('made-up-pass-1');
  await page.getByRole('button', { name: 'Actualizar contraseña' }).click();
  await expect(page).toHaveURL(/\/es\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { level: 1, name: 'Iniciar sesión' })).toBeVisible();
  expect(sent).toEqual([{ token: 'cd'.repeat(32), password: 'made-up-pass-1' }]);
});

test('the home page fits a 320 px phone in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 850 });
  for (const path of ['/', '/es/']) {
    await page.goto(path);
    await expect(page.locator('.shelf-header-actions').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBe(0);
  }
});

test('the student portal has no leftover English in Spanish', async ({ page }) => {
  await page.route('**/api/support', route => route.request().method() === 'GET' ? route.fulfill({ json: [
    { id: 'one', subject: 'Carta', status: 'unread', updatedAt: '2026-12-20T15:00:00Z', messages: [] },
    { id: 'two', subject: 'Pago', status: 'resolved', updatedAt: '2026-12-19T15:00:00Z', messages: [] },
  ] }) : route.continue());
  await page.route('**/api/orders', async route => {
    const response = await route.fetch();
    const orders = await response.json();
    await route.fulfill({ response, json: orders.map(order => order.id === 'pending-zelle' ? { ...order, paid: false, courtStateNeeded: false } : order) });
  });
  await page.goto('/es/?library=1');
  await page.locator('input[name="email"]').fill('learner@example.com');
  await page.locator('input[name="password"]').fill('correct-horse');
  await page.locator('main form button.btn-primary').first().click();
  const main = page.locator('main#main-content');
  await expect(main.getByRole('heading', { level: 1, name: 'Mis Clases' })).toBeVisible();
  await expect(main).toContainText('Administra tus cursos');
  await expect(main).toContainText('4 horas');
  await expect(main).toContainText('0 de 1 lecciones');
  await expect(main).toContainText('Saldo pendiente ($3.60)');
  await expect(main).toContainText('Completado el 2026-12-01 • Certificado n.º cert-refund');
  await expect(main.getByRole('heading', { level: 2, name: 'Manejo de la ira: reconocer, hacer una pausa y planear' })).toBeVisible();
  await expect(main).not.toContainText(/Manage your|Hours| of \d|lessons|Balance due|Completed on/);
  await main.getByRole('button', { name: /^Mensajes/ }).click();
  await expect(main.getByText('Abierta', { exact: true })).toBeVisible();
  await expect(main.getByText('Resuelta', { exact: true })).toBeVisible();
  await expect(main.getByRole('textbox', { name: 'Escribe una respuesta...' })).toBeVisible();
  await main.getByRole('button', { name: /Nuevo Mensaje a Soporte/ }).click();
  await expect(main.getByRole('textbox', { name: 'Mensaje', exact: true })).toBeVisible();
});

for (const [path, tab, open, send, failed, tooLong] of [
  ['/?library=1', /^Messages/, /New Support Message/, 'Send Message', 'The connection failed. Check your network and try again.', 'Enter a message of up to 4,000 characters'],
  ['/es/?library=1', /^Mensajes/, /Nuevo Mensaje a Soporte/, 'Enviar mensaje', 'La conexión falló. Revisa tu red e inténtalo de nuevo.', 'Escribe un mensaje de hasta 4,000 caracteres.'],
]) test(`a support message that fails says so in its own window and is sent once: ${path}`, async ({ page }) => {
  // Its own address, so these sign-ins do not use up the limit per minute of the tests after it.
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': '203.0.113.95' });
  // The list stays in this test, so the shared made-up data does not change.
  const threads = [];
  let posts = 0;
  let offline = true;
  await page.route('**/api/support', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: threads });
    if (offline) return route.abort();
    posts += 1;
    await new Promise(resolve => setTimeout(resolve, 400));
    const { subject, body } = route.request().postDataJSON();
    const time = '2026-12-30T15:00:00Z';
    threads.unshift({ id: 'sent-' + posts, subject, status: 'unread', updatedAt: time, messages: [{ id: 'm' + posts, time, body, sender: 'client', author: 'Ada Learner' }] });
    return route.fulfill({ status: 201, json: threads[0] });
  });
  await page.goto(path);
  await page.locator('input[name="email"]').fill('learner@example.com');
  await page.locator('input[name="password"]').fill('correct-horse');
  await page.locator('main form button.btn-primary').first().click();
  const main = page.locator('main#main-content');
  await main.getByRole('button', { name: tab }).click();
  await main.getByRole('button', { name: open }).first().click();
  const dialog = page.getByRole('dialog', { name: open });
  await expect(dialog.locator('#support-subject')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await main.getByRole('button', { name: open }).first().click();
  await dialog.locator('#support-subject').fill('Letter');
  await dialog.locator('#support-message').fill('Made-up question.');
  await dialog.getByRole('button', { name: send }).click();
  await expect(dialog.getByRole('alert')).toHaveText(failed);
  await expect(dialog.locator('#support-message')).toHaveValue('Made-up question.');
  offline = false;
  await dialog.getByRole('button', { name: send }).dblclick();
  await expect(dialog).toHaveCount(0);
  await expect(main.locator('.thread-item')).toHaveCount(1);
  expect(posts).toBe(1);
  const reply = main.locator('.card form');
  await page.route('**/api/support/*/reply', route => route.fulfill({ status: 400, json: { error: 'Enter a message of up to 4,000 characters' } }));
  await reply.locator('input').fill('Made-up reply');
  await reply.locator('button[type="submit"]').click();
  await expect(reply.getByRole('alert')).toHaveText(tooLong);
  await expect(reply.locator('input')).toHaveValue('Made-up reply');
});

for (const [path, title, library, certificates, browse, help, helpSubject, hours, hoursSubject, hoursBody] of [
  ['/', /New Support Message/, 'Library', 'Certificates', 'Browse courses', 'Apply for Help', 'Course assistance application', 'My hour count isn’t listed', 'My required hour count is not listed', /^The hour count I need[^]*Topic:/],
  ['/es/', /Nuevo Mensaje a Soporte/, 'Biblioteca', 'Certificados', 'Explorar cursos', 'Solicitar ayuda', 'Solicitud de ayuda para el curso', 'Mi cantidad de horas no aparece', 'La cantidad de horas que me piden no aparece', /^La cantidad de horas que necesito[^]*Tema:/],
]) test(`a prepared support message opens once, in the page language: ${path}`, async ({ page }) => {
  // Its own address, so these sign-ins do not use up the limit per minute of the tests after it.
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': '203.0.113.97' });
  const main = page.locator('main#main-content');
  const dialog = page.getByRole('dialog', { name: title });
  const header = page.locator('header.site-header');
  await page.goto(path);
  // Signed out: the window opens after the sign-in.
  await main.getByRole('button', { name: help, exact: true }).click();
  await page.locator('input[name="email"]').fill('learner@example.com');
  await page.locator('input[name="password"]').fill('correct-horse');
  await page.locator('main form button.btn-primary').first().click();
  await expect(dialog.locator('#support-subject')).toHaveValue(helpSubject);
  for (const [button, subject, body] of [[hours, hoursSubject, hoursBody], [help, helpSubject, /./]]) {
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // A later visit opens the page that was asked for, without the window.
    await main.getByRole('button', { name: browse, exact: true }).click();
    await header.getByRole('button', { name: certificates, exact: true }).click();
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(certificates);
    await main.getByRole('button', { name: browse, exact: true }).click();
    await header.getByRole('button', { name: library, exact: true }).click();
    await expect(main.locator('.filter-pills')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    // Asking again opens it again.
    await main.getByRole('button', { name: browse, exact: true }).click();
    await main.getByRole('button', { name: button, exact: true }).first().click();
    await expect(dialog.locator('#support-subject')).toHaveValue(subject);
    await expect(dialog.locator('#support-message')).toHaveValue(body);
  }
});

for (const [path, help] of [['/', 'Apply for Help'], ['/es/', 'Solicitar ayuda']]) test(`Escape closes a support window from its first moment: ${path}`, async ({ page }) => {
  // Its own address, so these sign-ins do not use up the limit per minute of the tests after it.
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': '203.0.113.98' });
  // Presses Escape as soon as the window is in the page. A person or a slow computer can be that quick.
  await page.addInitScript(() => {
    window.escapes = 0;
    new MutationObserver(() => {
      if (window.escapes || !document.querySelector('[role="dialog"]')) return;
      window.escapes += 1;
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(path);
  await page.locator('main#main-content').getByRole('button', { name: help, exact: true }).click();
  await page.locator('input[name="email"]').fill('learner@example.com');
  await page.locator('input[name="password"]').fill('correct-horse');
  await page.locator('main form button.btn-primary').first().click();
  await page.waitForFunction(() => window.escapes === 1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('main#main-content').getByRole('heading', { level: 1 })).toBeVisible();
});

for (const [path, open, submit, cancel] of [
  ['/?library=1', 'Apply for Refund', 'Submit refund request', 'Cancel'],
  ['/es/?library=1', 'Solicitar un reembolso', 'Enviar solicitud', 'Cancelar'],
]) test(`the refund form buttons fit a 320 px phone and use the page language: ${path}`, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  // The refund test above uses up the only completed order, so its refund status is cleared for this view.
  await page.route('**/api/orders', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json()).map(order => ({ ...order, refund: undefined })) });
  });
  await page.goto(path);
  await page.locator('input[name="email"]').fill('learner@example.com');
  await page.locator('input[name="password"]').fill('correct-horse');
  await page.locator('main form button.btn-primary').first().click();
  await page.getByRole('button', { name: open, exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const card = await dialog.boundingBox();
  for (const name of [submit, cancel]) {
    const button = await dialog.getByRole('button', { name, exact: true }).boundingBox();
    expect(button.x).toBeGreaterThanOrEqual(card.x + 28);
    expect(button.x + button.width).toBeLessThanOrEqual(card.x + card.width - 27);
  }
});

test('the skip link reaches the main content on form pages', async ({ page }) => {
  for (const [path, name] of [['/verify/', 'Skip to main content'], ['/es/verificar/', 'Saltar al contenido principal'], ['/es/', 'Saltar al contenido principal'], ['/no-such-page', 'Skip to main content'], ['/es/pagina-que-no-existe', 'Saltar al contenido principal']]) {
    await page.goto(path);
    await page.getByRole('link', { name }).press('Enter');
    await expect(page.locator('main#main-content')).toHaveCount(1);
    await expect(page.locator('main#main-content')).toBeFocused();
  }
});

test('keyboard users can tab to the bilingual skip link and jump to main content', async ({ page }) => {
  for (const [path, name] of [['/', 'Skip to main content'], ['/es/', 'Saltar al contenido principal'], ['/courses/anger-management/', 'Skip to main content'], ['/es/cursos/manejo-de-la-ira/', 'Saltar al contenido principal'], ['/no-such-page', 'Skip to main content'], ['/es/pagina-que-no-existe', 'Saltar al contenido principal']]) {
    await page.goto(path);
    const skip = page.getByRole('link', { name });
    await expect(skip).toHaveAttribute('href', '#main-content');
    await expect(skip).toHaveCSS('top', '-48px');
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await expect(skip).toHaveCSS('top', '12px');
    await skip.press('Enter');
    const main = page.locator('main#main-content');
    await expect(main).toHaveCount(1);
    await expect(main).toHaveAttribute('tabindex', '-1');
    await expect(main).toBeFocused();
  }
});

test('the free trial has exactly one main landmark', async ({ page }) => {
  for (const path of ['/?trial=1', '/es/?trial=1']) {
    await page.goto(path);
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.locator('#main-content')).toHaveCount(1);
  }
});

test('opening a course inside the site moves focus to its heading, a direct visit does not', async ({ page }) => {
  for (const [index, topic, name] of [
    ['/courses/', '/courses/anger-management/', 'Anger Management'],
    ['/es/cursos/', '/es/cursos/manejo-de-la-ira/', 'Manejo de la ira'],
  ]) {
    await page.goto(index);
    await page.locator('main').getByRole('link', { name: new RegExp(name) }).first().focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(topic);
    await expect(page.locator('#topic-title')).toBeFocused();
    await page.goto(topic);
    await expect(page.locator('#topic-title')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();
  }
});

test('Back and Forward open the trial, library, course and sign-in page that belong to the address', async ({ page }) => {
  for (const [home, signInLabel, libraryLabel] of [
    ['/', 'Sign in', 'Library'],
    ['/es/', 'Iniciar sesión', 'Biblioteca'],
  ]) {
    await page.context().clearCookies();
    await page.goto(home);
    await page.locator('.hero-ctas button').first().click();
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.hero-ctas')).toBeVisible();
    await expect(page.locator('.lesson-shell')).toHaveCount(0);
    await page.goForward();
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await page.goto(home);
    await page.getByRole('button', { name: signInLabel, exact: true }).click();
    await page.goBack();
    await expect(page.locator('.hero-ctas')).toBeVisible();
    await page.goForward();
    await page.locator('input[name="email"]').fill('learner@example.com');
    await page.locator('input[name="password"]').fill(password);
    await page.keyboard.press('Enter');
    await expect(page.locator('.hero-ctas')).toBeVisible();
    await page.getByRole('button', { name: libraryLabel, exact: true }).click();
    await page.locator('.enrollment-grid button.btn-primary').first().click();
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.portal-tabs')).toBeVisible();
    await expect(page.locator('.lesson-shell')).toHaveCount(0);
    await page.goForward();
    await expect(page.locator('.lesson-shell')).toBeVisible();
  }
});

test('a page or an answer that arrives late does not replace what was opened since', async ({ page }) => {
  await signInWhenReady(page, 'learner@example.com');
  let release;
  let held = null;
  const hold = name => { held = name; return new Promise(resolve => { release = () => { held = null; resolve(); }; }); };
  let gate = Promise.resolve();
  await page.route('**/api/orders', async route => { if (held === 'orders') await gate; await route.continue(); });
  await page.route(/\/api\/order\/order-(live|audio)(\/(tick|answer))?$/, async route => {
    const [, id, , action] = /order-(live|audio)(\/(tick|answer))?$/.exec(route.request().url());
    if (action === 'answer' && held === 'answer') await gate;
    const lesson = number => ({ title: id + ' lesson ' + number, text: 'Read this first.', question: 'Ready?', options: ['No', 'Yes'], minutes: 60 });
    await route.fulfill({ json: {
      id: 'order-' + id, paid: true, method: 'stripe', amount: 400, required: 3600,
      index: action === 'answer' ? 1 : 0, elapsed: action === 'answer' ? 0 : 3600,
      course: { id: 'anger-4', title: 'Anger Management', hours: 2, category: 'Anger Management', lessons: [lesson(1), lesson(2)] },
    } });
  });
  for (const [home, faq] of [['/', '/faq/'], ['/es/', '/es/preguntas-frecuentes/']]) {
    // The library answers after the visitor has gone on to the FAQ.
    await page.goto(home);
    const library = page.locator('.site-header').getByRole('button', { name: home === '/' ? 'Library' : 'Biblioteca', exact: true });
    await expect(library).toBeVisible();
    gate = hold('orders');
    const asked = page.waitForRequest('**/api/support');
    await library.click();
    await asked;
    await page.locator('.footer-links a[href="' + faq + '"]').click();
    const loaded = page.waitForResponse('**/api/orders');
    release();
    await loaded;
    await expect(page.getByText(home === '/' ? 'Loading your account…' : 'Cargando tu cuenta…')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(faq + '$'));
    await expect(page.locator('.portal-tabs')).toHaveCount(0);

    // The answer of one course is saved after another course was opened.
    await page.goto(home + '?order=order-audio');
    await expect(page.locator('.lesson-heading')).toHaveText('audio lesson 1');
    await page.evaluate(target => {
      history.pushState({ page: 'lesson' }, '', target);
      dispatchEvent(new PopStateEvent('popstate', { state: { page: 'lesson' } }));
    }, home + '?order=order-live');
    await expect(page.locator('.lesson-heading')).toHaveText('live lesson 1');
    gate = hold('answer');
    await page.locator('.quiz-opt input').nth(1).check();
    const submit = page.locator('.checkpoint-card button[type="submit"]');
    await submit.click();
    await page.goBack();
    await expect(page.locator('.lesson-heading')).toHaveText('audio lesson 1');
    await page.locator('.quiz-opt input').nth(1).check();
    await expect(submit).toBeDisabled();
    release();
    await expect(submit).toBeEnabled();
    await expect(page.locator('.lesson-heading')).toHaveText('audio lesson 1');
  }
});

test('Back to an order only reads it, and shows nothing private after sign-out', async ({ page }) => {
  await signInWhenReady(page, 'learner@example.com');
  // A made-up unpaid PayPal order, so the test does not depend on what earlier tests did to the shared ones.
  await page.route(/\/api\/order\/unpaid-paypal$/, async route => {
    const saved = await (await page.request.get('/api/order/order-live')).json();
    await route.fulfill({ json: { ...saved, id: 'unpaid-paypal', paid: false, method: 'paypal' } });
  });
  await page.goto('/?order=unpaid-paypal');
  await expect(page.locator('.payment-summary')).toBeVisible();
  await page.evaluate(() => history.replaceState(null, '', '/?order=unpaid-paypal&token=made-up'));
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.locator('.portal-tabs')).toBeVisible();
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.goBack();
  await expect(page.locator('.payment-summary')).toBeVisible();
  expect(posts).toEqual([]);
  await page.goForward();
  await expect(page.locator('.portal-tabs')).toBeVisible();
  await page.locator('.header-account summary').click();
  await page.locator('.header-account-panel button').last().click();
  await expect(page.locator('.hero-ctas')).toBeVisible();
  await page.goBack();
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await expect(page.locator('.payment-summary')).toHaveCount(0);
});

test('guides move focus to the heading when opened inside the site, and Ctrl+click opens a new tab', async ({ page, context }) => {
  for (const path of ['/guides/', '/es/guias/']) {
    await page.goto(path);
    await expect(page.locator('main h1')).not.toBeFocused();
    const link = page.locator('.guide-card h3 a').last();
    const href = await link.getAttribute('href');
    const opened = context.waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(async () => new URL((await opened).url()).pathname).toBe(href);
    await (await opened).close();
    await expect(page).toHaveURL(path);
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(href);
    await expect(page.locator('main h1')).toBeFocused();
    await page.goto(href);
    await expect(page.locator('main h1')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();
  }
});

test('opening the trial, sign-in, library, billing or a lesson moves focus to the heading', async ({ page }) => {
  const heading = page.locator('#main-content h1').first();
  for (const [home, signInLabel, libraryLabel] of [
    ['/', 'Sign in', 'Library'],
    ['/es/', 'Iniciar sesión', 'Biblioteca'],
  ]) {
    const press = async control => { await control.focus(); await page.keyboard.press('Enter'); };
    await page.context().clearCookies();
    await page.goto(home + '?trial=1');
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await expect(page.locator('body')).toBeFocused();
    await page.goto(home);
    const search = page.locator('header input').first();
    await search.pressSequentially('anger');
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('anger');
    await page.goto(home);
    await press(page.locator('.hero-ctas button'));
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await expect(heading).toBeFocused();
    await press(page.locator('main .link-action').first());
    await expect(page.locator('.hero-title')).toBeFocused();
    await press(page.getByRole('button', { name: signInLabel, exact: true }));
    await expect(heading).toBeFocused();
    await page.locator('input[name="email"]').fill('learner@example.com');
    await page.locator('input[name="password"]').fill(password);
    await page.keyboard.press('Enter');
    await expect(page.locator('.hero-title')).toBeFocused();
    await press(page.getByRole('button', { name: libraryLabel, exact: true }));
    await expect(page.locator('.portal-tabs')).toBeVisible();
    await expect(heading).toBeFocused();
    await press(page.locator('.header-account summary'));
    await press(page.locator('.header-account-panel button').first());
    await expect(page.locator('.data-table')).toBeVisible();
    await expect(heading).toBeFocused();
    await press(page.locator('.portal-tab').first());
    await press(page.locator('.enrollment-grid button.btn-primary').first());
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await expect(heading).toBeFocused();
    await page.reload();
    await expect(page.locator('.lesson-shell')).toBeVisible();
    await expect(page.locator('body')).toBeFocused();
  }
});

test('a wrong answer keeps focus on the answer button, the next lesson moves it to the heading', async ({ page }) => {
  test.setTimeout(120_000);
  await signInWhenReady(page, 'learner@example.com');
  const open = order => ({ ...order, index: 0, elapsed: order.required, course: { ...order.course, lessons: [order.course.lessons[0], { ...order.course.lessons[0], title: 'Second lesson' }] } });
  let order;
  await page.route(/\/api\/order\/order-live(\/tick)?$/, async route => {
    const response = await route.fetch();
    order = open(await response.json());
    await route.fulfill({ response, json: order });
  });
  await page.route(/\/api\/order\/order-live\/answer$/, route => route.request().postDataJSON().choice === 1
    ? route.fulfill({ json: { ...order, index: 1, elapsed: 0 } })
    : route.fulfill({ status: 400, json: { error: 'Review the lesson and try again' } }));
  await page.goto('/?order=order-live');
  const options = page.locator('.checkpoint-card input[type="radio"]');
  const submit = page.locator('.checkpoint-card button');
  await options.nth(0).check();
  await submit.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(submit).toBeFocused();
  await options.nth(1).check();
  await submit.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content h1')).toHaveText('Second lesson');
  await expect(page.locator('#main-content h1')).toBeFocused();
});

test('a lesson moves on when the answer was saved but its reply was lost', async ({ page }) => {
  await signInWhenReady(page, 'learner@example.com');
  let saved = false;
  const open = order => ({ ...order, index: saved ? 1 : 0, elapsed: saved ? 0 : order.required, course: { ...order.course, lessons: [order.course.lessons[0], { ...order.course.lessons[0], title: 'Second lesson' }] } });
  await page.route(/\/api\/order\/order-live(\/tick)?$/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: open(await response.json()) });
  });
  await page.route(/\/api\/order\/order-live\/answer$/, route => { saved = true; return route.abort(); });
  await page.goto('/?order=order-live');
  await page.locator('.checkpoint-card input[type="radio"]').nth(1).check();
  await page.locator('.checkpoint-card button').click();
  await expect(page.getByRole('alert')).toBeVisible();
  const heading = page.locator('#main-content h1');
  await expect(heading).toHaveText('Second lesson');
  await expect(heading).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.checkpoint-card input:checked')).toHaveCount(0);
});

test('text pages keep a side margin on phones and tablets', async ({ page }) => {
  for (const [width, margin] of [[320, 16], [768, 24]]) {
    await page.setViewportSize({ width, height: 850 });
    for (const path of ['/faq/', '/es/preguntas-frecuentes/', '/about/', '/refunds/', '/es/privacidad/', '/terms/', '/accessibility/', '/guides/']) {
      await page.goto(path);
      const heading = page.locator('main h1');
      await expect(heading).toBeVisible();
      expect(await heading.evaluate(node => Math.round(node.getBoundingClientRect().left)), `${path} at ${width}`).toBe(margin);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBe(0);
    }
  }
});

test('a lesson warning about a lost connection goes away once the time is saved again', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await page.locator('[name=email]').fill('learner@example.com');
  await page.locator('[name=password]').fill('correct-horse');
  await page.locator('form button.btn-primary').click();
  await expect(page.locator('.header-account')).toBeVisible();
  let fail = true;
  await page.route('**/api/order/order-live/tick', route => fail ? route.abort() : route.continue());
  await page.goto('/?order=order-live');
  const warning = page.getByRole('alert').filter({ hasText: 'The connection failed' });
  await expect(warning).toBeVisible({ timeout: 15_000 });
  fail = false;
  await expect(warning).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.timer-clock')).toBeVisible();
});

test('narration comes back with Try again after a short loss of connection', async ({ page }) => {
  test.setTimeout(150_000);
  await signInWhenReady(page, 'learner@example.com');
  const wav = fs.readFileSync('demo-audio/demo-1-female.wav');
  let recording = true;
  let online = false;
  await page.route(/\/api\/order\/order-live(\/tick)?$/, async route => {
    const response = await route.fetch();
    const order = await response.json();
    const narration = recording ? { provider: 'google', female: 'wavenet-sample.mp3', ...(recording === 'switch' ? { male: 'second.mp3' } : {}) } : undefined;
    return route.fulfill({ response, json: { ...order, course: { ...order.course, lessons: order.course.lessons.map(lesson => ({ ...lesson, narration })) } } });
  });
  await page.route('**/api/narration/voices*', route => recording ? route.fulfill({ json: { chirp: false } })
    : online ? route.fulfill({ json: { chirp: true } }) : route.abort());
  await page.route('**/api/order/order-live/audio/**', route => {
    if (!online) return route.abort();
    // Model a seekable recording. Chromium needs byte ranges to restore a position.
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
    return route.fulfill({
      status: 206,
      headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + end + '/' + wav.length },
      body: wav.subarray(start, end + 1),
    });
  });
  for (const [home, listen, retry] of [['/', 'Listen', 'Try again'], ['/es/', 'Escuchar', 'Volver a intentar']]) {
    for (recording of [true, false]) {
      online = false;
      await page.goto(home + '?order=order-live');
      await page.getByRole('button', { name: listen, exact: true }).click();
      const player = page.locator('.audio-player');
      if (recording) await page.locator('audio').evaluate(media => { media.play().catch(() => {}); });
      await expect(player.getByRole('alert')).toBeVisible();
      online = true;
      await player.getByRole('button', { name: retry }).click();
      await expect(player.getByRole('alert')).toHaveCount(0);
      await expect(player.getByRole('button', { name: retry })).toHaveCount(0);
      if (recording) await expect(page.locator('audio')).toBeFocused();
      else await expect(player.locator('.narration-controls .btn-primary')).toBeFocused();
    }
  }
  recording = 'switch';
  online = true;
  await page.goto('/?order=order-live');
  await page.getByRole('button', { name: 'Listen', exact: true }).click();
  const audio = page.locator('.audio-player audio');
  await audio.evaluate(el => el.load());
  await expect.poll(() => audio.evaluate(el => el.readyState)).toBeGreaterThan(0);
  await audio.evaluate(el => {
    el.currentTime = 2;
    el.dispatchEvent(new Event('error'));
  });
  const profiles = page.getByRole('group', { name: 'Recorded narration' });
  await profiles.getByRole('button', { name: 'Recorded narration · Man', exact: true }).click();
  await expect(audio).toHaveAttribute('src', /\/male/);
  await expect.poll(() => audio.evaluate(el => el.readyState)).toBeGreaterThan(0);
  expect(await audio.evaluate(el => el.currentTime)).toBe(0);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await profiles.getByRole('button', { name: 'Recorded narration · Woman', exact: true }).click();
  await expect(audio).toHaveAttribute('src', /\/female/);
  await expect.poll(() => audio.evaluate(el => el.currentTime)).toBeCloseTo(2, 1);
});

test('the site opens in a browser that refuses to save site data', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException('Access is denied for this document.', 'SecurityError'); } });
    }
  });
  let reports = 0;
  page.on('request', request => { if (request.url().endsWith('/api/client-error')) reports += 1; });
  for (const [path, heading] of [['/verify/', 'Verify certificate'], ['/es/verificar/', 'Verificar certificado']]) {
    await page.goto(path);
    await expect(page.locator('main h1')).toHaveText(heading);
    await expect(page.locator('.site-header')).toBeVisible();
  }
  await page.goto('/?trial=1');
  await page.getByRole('button', { name: 'Listen', exact: true }).click();
  await expect(page.locator('.audio-title')).toBeVisible();
  await page.goto('/');
  await page.locator('.lang-toggle a[lang="es"]').click();
  await expect(page).toHaveURL(/\/es\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('.site-header')).toBeVisible();
  expect(reports).toBe(0);
});

for (const es of [false, true]) {
  test('portal busy state follows the latest keyboard request ' + (es ? 'ES' : 'EN'), async ({ page }) => {
    await signIn(page, 'learner@example.com');
    await page.goto(es ? '/es/' : '/', { waitUntil: 'networkidle' });
    const library = page.locator('.site-header .link-action').filter({ hasText: /^(Library|Biblioteca|Mis clases)$/ }).first();
    const busy = page.getByRole('status').filter({ hasText: es ? 'Cargando tu cuenta…' : 'Loading your account…' });
    const pending = [];
    await page.route('**/api/orders', route => { pending.push(route); });
    async function open(n) {
      await library.press('Enter');
      await expect.poll(() => pending.length).toBe(n);
      await expect(busy).toBeVisible();
    }
    async function settle(i, ok) {
      const done = page.waitForEvent(ok ? 'requestfinished' : 'requestfailed', r => r === pending[i].request());
      if (ok) await pending[i].fulfill({ json: [] });
      else await pending[i].abort();
      await done;
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    }
    await open(1);
    await open(2);
    await open(3);
    await settle(0, true);
    await expect(busy).toBeVisible();
    await settle(1, false);
    await expect(busy).toBeVisible();
    await settle(2, true);
    await expect(busy).toHaveCount(0);
    await expect(page.locator('.portal-tabs').first()).toBeVisible();
    await open(4);
    await settle(3, false);
    await expect(busy).toHaveCount(0);
    await open(5);
    const faq = es ? '/es/preguntas-frecuentes/' : '/faq/';
    await page.locator('.footer-links a[href="' + faq + '"]').press('Enter');
    await expect(busy).toHaveCount(0);
    await settle(4, true);
    await expect(page).toHaveURL(faq);
  });
}

// Run after the navigation cases so this extra login does not consume their shared sign-in allowance.
test('a staff reply stays with the customer it was written for and is sent once', async ({ page }) => {
  const thread = (id, clientName, status = 'unread') => ({
    id, subject: 'Question from ' + clientName, status, updatedAt: '2026-12-31T12:00:00.000Z', clientName, clientEmail: id + '@example.com',
    messages: [{ id: id + '-1', time: '2026-12-31T12:00:00.000Z', body: 'Made-up question.', sender: 'client', author: clientName }],
  });
  const ada = thread('ada', 'Ada');
  const ben = thread('ben', 'Ben');
  const sent = [];
  let release;
  await page.route(/\/api\/admin\/support(?:\?|$)/, route => route.fulfill({ json: [ada, ben] }));
  await page.route('**/api/admin/support/*/reply', async route => {
    const id = route.request().url().split('/').at(-2);
    sent.push([id, route.request().postDataJSON().body]);
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ json: { ...(id === 'ada' ? ada : ben), status: 'open' } });
  });
  await signInWhenReady(page, 'admin@example.com');
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await page.locator('.admin-nav-btn').filter({ hasText: 'Support Inbox' }).click();
  const box = page.getByPlaceholder('Reply to client...');
  const open = name => page.locator('.thread-item').filter({ hasText: 'Question from ' + name }).click();

  await open('Ada');
  await box.fill('For Ada only');
  await open('Ben');
  await expect(box).toHaveValue('');
  await box.press('Enter');
  expect(sent).toEqual([]);
  await open('Ada');
  await expect(box).toHaveValue('For Ada only');

  // With the Unread filter the answered conversation leaves the list and the next one opens.
  await page.locator('.filter-pill').filter({ hasText: 'Unread' }).click();
  await box.press('Enter');
  await box.press('Enter');
  await expect.poll(() => sent.length).toBe(1);
  await box.press('End');
  await box.pressSequentially(', more');
  release();
  await expect(page.locator('.inbox-layout h2')).toHaveText('Question from Ben');
  await expect(box).toHaveValue('');
  await page.keyboard.type('typed on');
  await expect(box).toHaveValue('');
  await page.locator('.filter-pill').filter({ hasText: 'All' }).click();
  await open('Ada');
  await expect(box).toHaveValue('For Ada only, more');
  expect(sent).toEqual([['ada', 'For Ada only']]);
});

async function startClarityServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-clarity-e2e-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(password, salt, 64).toString('hex');
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      learner: { id: 'learner', name: 'Ada Learner', email: 'learner@example.com', salt, password: passwordHash },
    },
    sessions: {},
    courses: {},
    orders: {},
    supportThreads: {},
  }));
  const port = 3012;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: path.resolve('.'),
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      PORT: String(port),
      BASE_URL: 'http://127.0.0.1:' + port,
      DATA_FILE: dataFile,
      DEMO: 'false',
      CLARITY_PROJECT_ID: 'abcd1234',
    },
    stdio: 'ignore',
  });
  const base = 'http://127.0.0.1:' + port;
  const started = Date.now();
  while (Date.now() - started < 15000) {
    try {
      const health = await fetch(base + '/api/health');
      if (health.ok) return { child, base, stop: () => child.kill('SIGTERM') };
    } catch { /* retry */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  child.kill('SIGTERM');
  throw new Error('Clarity production server did not start');
}

test('Clarity stays off by default and public pages keep the strict CSP', async ({ page, request }) => {
  const home = await request.get('/');
  expect(home.headers()['content-security-policy'] || '').not.toMatch(/clarity\.ms|c\.bing\.com/);
  expect(home.headers()['content-security-policy'] || '').not.toMatch(/script-src[^;]*unsafe-inline/);
  expect(await home.text()).not.toMatch(/co-clarity-id|\/clarity\.js/);
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: /analytics/i })).toHaveCount(0);
  await expect(page.locator('script[src="/clarity.js"]')).toHaveCount(0);
  await page.goto('/privacy');
  await expect(page.getByText(/Microsoft Clarity/)).toBeVisible();
  await page.goto('/es/privacidad/');
  await expect(page.getByText(/Microsoft Clarity/)).toBeVisible();
});

test('Clarity consent gates the recorder and private routes stay excluded', async ({ page, browser }) => {
  const server = await startClarityServer();
  const context = await browser.newContext();
  const clarityPage = await context.newPage();
  const loaded = [];
  await clarityPage.route('https://www.clarity.ms/**', route => {
    loaded.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments)};' });
  });
  try {
    const home = await clarityPage.goto(server.base + '/');
    expect(home.headers()['content-security-policy'] || '').toMatch(/clarity\.ms/);
    await expect(clarityPage.getByRole('dialog', { name: 'Optional analytics' })).toBeVisible();
    expect(loaded).toEqual([]);
    await clarityPage.getByRole('button', { name: 'Decline' }).click();
    await expect(clarityPage.getByRole('dialog', { name: 'Optional analytics' })).toHaveCount(0);
    expect(loaded).toEqual([]);

    await clarityPage.evaluate(() => localStorage.removeItem('courtordered-clarity-consent'));
    await clarityPage.goto(server.base + '/faq/');
    await expect(clarityPage.getByRole('dialog', { name: 'Optional analytics' })).toBeVisible();
    await clarityPage.getByRole('button', { name: 'Accept analytics' }).click();
    await expect.poll(() => loaded.length).toBeGreaterThan(0);
    await expect(clarityPage.locator('form')).toHaveCount(0);

    await clarityPage.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(clarityPage).toHaveURL(/app=signin/);
    await expect(clarityPage.locator('script[src="/clarity.js"]')).toHaveCount(0);
    await expect(clarityPage.locator('form.card')).toHaveAttribute('data-clarity-mask', 'true');

    await clarityPage.goto(server.base + '/verify/');
    expect((await clarityPage.goto(server.base + '/verify/')).headers()['content-security-policy'] || '').not.toMatch(/clarity\.ms/);
    await expect(clarityPage.locator('script[src="/clarity.js"]')).toHaveCount(0);

    await clarityPage.goto(server.base + '/?trial=1');
    await expect(clarityPage.locator('script[src="/clarity.js"]')).toHaveCount(0);

    await clarityPage.goto(server.base + '/courses/official-dui-dwi-school/');
    await expect(clarityPage.locator('script[src="/clarity.js"]')).toHaveCount(0);

    await clarityPage.goto(server.base + '/');
    await clarityPage.getByRole('button', { name: 'Sign in', exact: true }).click();
    await clarityPage.locator('input[name="email"]').fill('learner@example.com');
    await clarityPage.locator('input[name="password"]').fill(password);
    await clarityPage.locator('form.card').getByRole('button', { name: 'Sign in' }).click();
    await expect(clarityPage.getByRole('button', { name: 'Library' })).toBeVisible();
    await clarityPage.goto(server.base + '/');
    await expect(clarityPage.locator('script[src="/clarity.js"]')).toHaveCount(0);
    const signedInHome = await clarityPage.request.get(server.base + '/');
    expect(await signedInHome.text()).not.toMatch(/co-clarity-id/);
    expect(signedInHome.headers()['content-security-policy'] || '').not.toMatch(/clarity\.ms/);

    const spanishContext = await browser.newContext();
    const spanish = await spanishContext.newPage();
    await spanish.goto(server.base + '/es/');
    await expect(spanish.getByRole('dialog', { name: 'Analítica opcional' })).toBeVisible();
    await spanishContext.close();
  } finally {
    await context.close();
    server.stop();
  }
});


