import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const web = process.env.T15_WEB_ORIGIN ?? 'http://127.0.0.1:3115';
const api = (process.env.T15_BACKEND_URL ?? 'http://127.0.0.1:7213') + '/api/v1/public/episodes';
const slug = 'ep-210-produto-alem-das-features-o-que-todo-dev-precisa-entender-com-erika-oliveira';
const path = '/episodes/' + slug;
const clip = '090d5e43-b2ad-467f-a17a-b4af015a88b1';
const heading = /Produto além das features/;
const output = process.argv[2];
assert.ok(output, 'Provide a path for sanitized evidence');

const listResponse = await fetch(api + '?page=1&pageSize=6');
const detailResponse = await fetch(api + '/' + slug);
assert.equal(listResponse.status, 200);
assert.equal(detailResponse.status, 200);
const catalog = await listResponse.json();
const detail = await detailResponse.json();
const listed = catalog.items.find(item => item.slug === slug);
assert.ok(listed);
assert.equal(listed.number, 210);
assert.equal(listed.url, detail.url);
assert.equal(new URL(detail.url).hostname, 'omny.fm');
assert.equal(detail.guests[0].id, listed.guests[0].id);
assert.equal(detail.guests[0].name, 'Reginaldo');
assert.equal(detail.guests[0].jobTitle, 'Developer');
assert.equal(detail.guests[0].company, 'Builders');
const banners = await fetch(new URL('/api/v1/public/banners/latest', api));
assert.equal(banners.status, 200);
const bannerPayload = await banners.json();
const bannerItems = Array.isArray(bannerPayload) ? bannerPayload : bannerPayload.data ?? bannerPayload.result ?? bannerPayload.value;
assert.ok(bannerItems.some(item => item.name === 'Destaque de teste'));
const legacyApi = await fetch(api + '/210', { redirect: 'manual' });
const legacyWeb = await fetch(web + '/episodes/210', { redirect: 'manual' });
assert.equal(legacyApi.status, 301);
assert.equal(legacyApi.headers.get('location'), '/api/v1/public/episodes/' + slug);
assert.equal(legacyWeb.status, 308);
assert.equal(new URL(legacyWeb.headers.get('location'), web).pathname, path);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH }
    : { channel: process.env.CHROMIUM_CHANNEL ?? 'chrome' })
});
const routes = [
  { name: 'home', url: '/', width: 1440, play: 'Reproduzir episódio em destaque', pause: 'Pausar episódio em reprodução' },
  { name: 'list', url: '/episodes', width: 390, play: 'Reproduzir episódio 210', pause: 'Pausar' },
  { name: 'detail', url: path, width: 1440, play: 'Reproduzir', pause: 'Pausar' }
];

async function checkPlayback(surface) {
  const mobile = surface.name === 'list';
  const page = await browser.newPage({ viewport: { width: surface.width, height: 900 }, hasTouch: mobile });
  page.setDefaultTimeout(20000);
  const mediaRequests = [];
  const mediaReplies = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  page.on('request', request => {
    if (request.resourceType() === 'media') mediaRequests.push(request.url());
  });
  page.on('response', response => {
    if (response.request().resourceType() === 'media') {
      mediaReplies.push({
        host: new URL(response.url()).hostname,
        status: response.status(),
        contentType: response.headers()['content-type']
      });
    }
  });

  try {
    assert.equal((await page.goto(web + surface.url, { waitUntil: 'domcontentloaded' })).status(), 200);
    const mini = page.getByRole('complementary', { name: 'Player persistente' });
    const full = page.getByRole('region', { name: 'Player do episódio', exact: true });
    const hero = page.getByRole('article', { name: 'Player do episódio em destaque' });
    const player = surface.name === 'home' ? hero : surface.name === 'detail' ? full : mini;
    const play = (mobile ? page : player).getByRole('button', { name: surface.play, exact: true });
    const slider = player.getByRole('slider').filter({ visible: true });

    await play.waitFor();
    if (surface.name === 'home') {
      await hero.getByText('com Reginaldo', { exact: true }).waitFor();
      await hero.getByText('Developer · Builders', { exact: true }).waitFor();
      assert.equal(await hero.getByRole('heading', { name: heading }).getByRole('link').getAttribute('href'), path);
    }
    if (surface.name === 'detail') await page.getByRole('heading', { level: 1, name: heading }).waitFor();
    if (!mobile) assert.ok(await slider.isDisabled());
    const audio = await page.locator('audio').elementHandle();
    assert.ok(audio);
    assert.equal(await audio.getAttribute('src'), null);
    assert.equal(mediaRequests.length, 0);

    if (mobile) await play.tap();
    else await play.press('Enter');
    await page.waitForFunction(() => {
      const audio = document.querySelector('audio');
      return audio && !audio.paused && !audio.error && audio.readyState >= 2 && audio.currentTime >= 2 && audio.played.length > 0;
    }, undefined, { timeout: 45000 });
    assert.equal(new URL(page.url()).pathname, surface.url);
    assert.equal(await page.locator('audio').count(), 1);
    const snapshot = () => audio.evaluate(element => ({
      source: element.currentSrc,
      position: element.currentTime,
      duration: element.duration,
      played: element.played.length ? element.played.end(element.played.length - 1) : 0,
      decodedBytes: element.webkitAudioDecodedByteCount,
      paused: element.paused,
      mediaError: element.error?.code ?? null
    }));
    const started = await snapshot();
    const source = new URL(started.source);
    assert.equal(source.protocol, 'https:');
    assert.ok(source.pathname.includes(clip));
    assert.ok(mediaRequests.includes(started.source));
    const liveReply = mediaReplies.find(reply => [200, 206].includes(reply.status) &&
      /audio\/mpeg/i.test(reply.contentType ?? '') &&
      /(^|\.)(tritondigital\.com|omnycontent\.com|omny\.fm)$/i.test(reply.host));
    assert.ok(liveReply, 'Expected a live MP3 delivery response');
    assert.ok(Number.isFinite(started.duration) && started.duration > 60);
    assert.ok(started.played >= 2);
    if (started.decodedBytes !== undefined) assert.ok(started.decodedBytes > 0);
    assert.ok(await slider.isEnabled());
    assert.ok(Math.abs(Number(await slider.getAttribute('max')) - started.duration) < 1);

    const pause = player.getByRole('button', { name: surface.pause, exact: true });
    await pause.click();
    await page.waitForFunction(() => document.querySelector('audio')?.paused);
    const paused = await snapshot();
    const visiblePosition = () => slider.evaluate(element => Number(element.value));
    assert.ok(Math.abs(await visiblePosition() - paused.position) < 1);
    await page.waitForTimeout(300);
    assert.equal((await snapshot()).position, paused.position);

    let resumePoint = paused.position;
    if (surface.name === 'detail') {
      await full.getByRole('button', { name: 'Avançar 15 segundos', exact: true }).click();
      await page.waitForFunction(position => {
        const audio = document.querySelector('audio');
        return audio.paused && !audio.seeking && Math.abs(audio.currentTime - position - 15) < 1;
      }, paused.position);
      resumePoint = (await snapshot()).position;
      assert.ok(Math.abs(await visiblePosition() - resumePoint) < 1);
    }

    const resume = player.getByRole('button', { name: mobile ? 'Reproduzir' : surface.play, exact: true });
    await resume.click();
    await page.waitForFunction(position => {
      const audio = document.querySelector('audio');
      return !audio.paused && audio.currentTime > position + 0.5;
    }, resumePoint);

    let persistedOnNavigation;
    if (mobile) {
      await mini.getByRole('link', { name: 'Abrir episódio', exact: true }).click();
      await page.waitForURL(web + path);
      await full.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      persistedOnNavigation = await audio.evaluate(element => element === document.querySelector('audio') && !element.paused);
      assert.ok(persistedOnNavigation);
    }
    const last = await snapshot();
    assert.equal(last.source, started.source);
    assert.equal(last.mediaError, null);
    assert.deepEqual(errors, []);
    return {
      page: surface.name, viewport: surface.width, clip, mediaRequestsBeforePlay: 0, delivery: liveReply,
      playedSeconds: started.played, decodedBytes: started.decodedBytes, duration: started.duration,
      pausedAt: paused.position, resumePoint, advancedTo: last.position, persistedOnNavigation
    };
  } catch (error) {
    console.error(JSON.stringify({
      page: surface.name, error: error.message, mediaHosts: mediaRequests.map(url => new URL(url).hostname), mediaReplies, errors
    }));
    throw error;
  } finally {
    await page.close();
  }
}

const evidence = {
  catalog: { episode: 210, slug, category: detail.category.key, urlMatches: true, guestRoleRenderedOnHome: true, apiRedirect: 301, webRedirect: 308 },
  playback: [],
  failedPages: []
};
try {
  for (const surface of routes) {
    try {
      const result = await checkPlayback(surface);
      evidence.playback.push(result);
      console.log(JSON.stringify(result));
    } catch {
      evidence.failedPages.push(surface.name);
    }
  }
  await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  assert.deepEqual(evidence.failedPages, [], 'All three pages must complete live playback');
} finally {
  await browser.close();
}
