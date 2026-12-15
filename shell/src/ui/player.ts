/**
 * The training video player: a large Vimeo or YouTube player over the IDE. The page's CSP allows no outside script, so
 * neither player library is here; the frame is spoken to with the postMessage protocol that library uses, only to know
 * where the video is and when it has ended. Everything it sends is data: an event name and a time are read, nothing else.
 */
import type { Video } from '../types';
import { STORAGE_PREFIX } from '../config';
import { lang, tr } from '../i18n';

/** Where each host's player is served from (also the origin its messages come from). Keep in step with frame-src. */
const PLAYERS: Record<Video['host'], string> = { vimeo: 'https://player.vimeo.com', youtube: 'https://www.youtube-nocookie.com' };
export const HOSTS: Record<Video['host'], string> = { vimeo: 'Vimeo', youtube: 'YouTube' };
const POSITIONS = `${STORAGE_PREFIX}.videos`;
const SILENT_MS = 8000; // no word from the player by then: the network may block the host

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** The video's own page on its host (Vimeo: with the code of an unlisted one; YouTube: from `at` seconds). */
export const videoUrl = (v: Video, code?: string, at = 0) =>
  v.host === 'youtube' ? `https://www.youtube.com/watch?v=${v.id}${at > 10 ? `&t=${Math.floor(at)}s` : ''}` : `https://vimeo.com/${v.id}${code ? `/${code}` : ''}`;

/** The address to play it at, from `at` seconds. */
function playerSrc(v: Video, at: number, code?: string): string {
  const from = Math.floor(at);
  // A learner who reads the coach in Japanese or Korean gets the YouTube player in that language, with captions on
  // (in that language where the video has them; the recordings are in English).
  const captions = lang() === 'en' ? '' : `&hl=${lang()}&cc_lang_pref=${lang()}&cc_load_policy=1`;
  if (v.host === 'youtube')
    // enablejsapi + origin: the player talks to this page. youtube-nocookie: no cookies until the learner presses play.
    return `${PLAYERS.youtube}/embed/${v.id}?enablejsapi=1&origin=${encodeURIComponent(location.origin)}&autoplay=1&rel=0&playsinline=1&iv_load_policy=3${captions}${from > 10 ? `&start=${from}` : ''}`;
  return `${PLAYERS.vimeo}/video/${v.id}?${code ? `h=${code}&` : ''}dnt=1&autoplay=1&title=0&byline=0&portrait=0${from > 10 ? `#t=${from}s` : ''}`; // dnt: no tracking cookies
}

export class Player {
  private box: HTMLElement | null = null;
  private frame: HTMLIFrameElement | null = null;
  private note: HTMLElement | null = null;
  private video: Video | null = null;
  private onWatched: () => void = () => undefined;
  private heard = false;
  private saved = 0;
  private timers: number[] = [];

  /** `codes` gets the codes of unlisted videos from the namespace, once the learner is signed in. */
  constructor(private host: HTMLElement, private codes: () => Promise<Record<string, string>>) {
    window.addEventListener('message', (e) => this.receive(e));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.video) this.close();
    });
  }

  get playing(): Video | null {
    return this.video;
  }

  /** Play a video. `onWatched` runs when it ends, or when the learner says they have watched it. */
  open(video: Video, onWatched: () => void): void {
    this.close();
    this.video = video;
    this.onWatched = onWatched;
    this.heard = false;
    this.saved = this.positions()[video.id] || 0;
    const site = HOSTS[video.host];

    const el = (tag: string, cls: string, text = '') => {
      const x = document.createElement(tag);
      x.className = cls;
      x.textContent = text;
      return x;
    };
    this.box = el('div', 'ac-theatre');
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-label', video.title);
    const inner = el('div', 'ac-theatre-box');

    const head = el('div', 'ac-theatre-head');
    const close = el('button', 'ac-icon', '✕');
    close.title = tr('Close the video');
    close.setAttribute('aria-label', 'Close the video');
    close.addEventListener('click', () => this.close());
    head.append(el('strong', '', video.title), close);

    this.frame = document.createElement('iframe');
    this.frame.className = 'ac-theatre-frame';
    this.frame.title = video.title;
    this.frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    // Both hosts check which site embeds a video (YouTube refuses to play without it), and the page itself sends no
    // referrer to other sites: send the origin only.
    this.frame.referrerPolicy = 'strict-origin-when-cross-origin';
    // No top navigation: whatever the player does, it cannot take the learner away from the IDE.
    this.frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');

    const foot = el('div', 'ac-theatre-foot');
    const note = (this.note = el('span', 'ac-theatre-note'));
    const link = el('a', 'ac-btn', tr('Open on {site}', { site })) as HTMLAnchorElement;
    link.target = '_blank';
    link.rel = 'noopener';
    const done = el('button', 'ac-btn ac-primary', tr('I’ve watched it'));
    done.addEventListener('click', () => this.finish());
    foot.append(note, link, done);
    const play = (code?: string) => {
      if (this.video !== video || !this.frame) return;
      link.href = videoUrl(video, code, this.saved);
      this.frame.src = playerSrc(video, this.saved, code);
    };
    if (!video.unlisted) play();
    else
      void this.codes().then(
        (c) => (c[video.id] ? play(c[video.id]) : (note.textContent = tr('This video is not set up in this namespace. Ask your administrator to run the installer again, or go on without it.'))),
        () => (note.textContent = tr('Sign in to the IDE to watch this video.')),
      );

    inner.append(head, this.frame, foot);
    this.box.append(inner);
    this.host.append(this.box);
    close.focus();

    // Ask until it answers: the player may not be listening yet when its frame loads.
    this.timers.push(
      window.setInterval(() => {
        if (!this.heard) this.subscribe();
      }, 500),
      window.setTimeout(() => {
        if (!this.heard) note.textContent = tr('Nothing playing? Your network may block {site}. Try it in a new tab, or go on without the video.', { site });
      }, SILENT_MS),
    );
  }

  close(): void {
    for (const t of this.timers) clearTimeout(t); // clears intervals too
    this.timers = [];
    this.box?.remove();
    this.box = this.frame = this.note = this.video = null;
  }

  private finish(): void {
    const { video, onWatched } = this;
    if (!video) return;
    this.remember(video.id, 0);
    this.close();
    onWatched();
  }

  private post(message: object): void {
    if (this.video) this.frame?.contentWindow?.postMessage(JSON.stringify(message), PLAYERS[this.video.host]);
  }

  private subscribe(): void {
    if (this.video?.host === 'youtube') this.post({ event: 'listening', id: 1, channel: 'widget' }); // the player then sends infoDelivery
    else for (const value of ['timeupdate', 'ended']) this.post({ method: 'addEventListener', value });
  }

  private receive(e: MessageEvent): void {
    if (!this.video || e.origin !== PLAYERS[this.video.host] || e.source !== this.frame?.contentWindow) return;
    let m: any = e.data;
    try {
      if (typeof m === 'string') m = JSON.parse(m);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (this.video.host === 'youtube') return this.fromYouTube(m);
    if (m.event === 'ready') return this.subscribe();
    this.heard = true;
    // The player answers to both its old and its new event names.
    if (m.event === 'playProgress' || m.event === 'timeupdate') this.at(Number(m.data?.seconds));
    if (m.event === 'ended' || m.event === 'finish') this.finish();
  }

  /** YouTube's widget protocol: `infoDelivery` carries the time and the state (0 = ended); errors come as `onError`. */
  private fromYouTube(m: any): void {
    if (!this.heard) {
      this.heard = true;
      for (const name of ['onStateChange', 'onError']) this.post({ event: 'command', func: 'addEventListener', args: [name], id: 1, channel: 'widget' });
    }
    const info = m.info && typeof m.info === 'object' ? m.info : {};
    if (m.event === 'infoDelivery' || m.event === 'initialDelivery') this.at(Number(info.currentTime));
    if (m.event === 'onError' && this.note) this.note.textContent = tr('This video does not play here (YouTube error {code}). Open it on YouTube, or go on without it.', { code: Number(m.info) || '?' });
    if ((m.event === 'infoDelivery' && info.playerState === 0) || (m.event === 'onStateChange' && m.info === 0)) this.finish();
  }

  /** The player says where it is: keep it, every 5 seconds or so. */
  private at(seconds: number): void {
    if (!this.video || !(seconds > 0) || Math.abs(seconds - this.saved) < 5) return;
    this.saved = seconds;
    this.remember(this.video.id, seconds);
  }

  private positions(): Record<string, number> {
    try {
      return JSON.parse(localStorage.getItem(POSITIONS) || '{}') || {};
    } catch {
      return {};
    }
  }

  /** Where the learner is in a video, so closing it loses nothing. 0 forgets it. */
  private remember(id: string, at: number): void {
    const all = this.positions();
    if (at) all[id] = Math.floor(at);
    else delete all[id];
    localStorage.setItem(POSITIONS, JSON.stringify(all));
  }
}
