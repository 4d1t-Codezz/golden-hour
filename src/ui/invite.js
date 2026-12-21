const WEB_GAME_URL = 'https://4d1t-codezz.github.io/golden-hour/';

/** Room invite for a friend. The desktop app's own address opens nowhere else, so it shares the web one. */
export function inviteUrl(pageUrl, code) {
  const page = new URL(pageUrl);
  const url = /^https?:$/.test(page.protocol) ? page : new URL(WEB_GAME_URL);
  url.searchParams.set('mode', 'houston');
  url.searchParams.set('room', code);
  url.searchParams.delete('debug');
  return url.href;
}
