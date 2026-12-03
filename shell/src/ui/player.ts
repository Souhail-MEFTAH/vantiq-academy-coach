/**
 * The training video player: a large Vimeo player over the IDE. The page's CSP allows no outside script, so Vimeo's
 * player library is not here; the frame is spoken to with the postMessage protocol that library uses, only to know
 * where the video is and when it has ended. Everything it sends is data: an event name and a time are read, nothing else.
 */
import type { Video } from '../types';
import { STORAGE_PREFIX } from '../config';

const PLAYER = 'https://player.vimeo.com';
const POSITIONS = `${STORAGE_PREFIX}.videos`;
const SILENT_MS = 8000; // no word from the player by then: the network may block Vimeo

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

export const vimeoUrl = (v: Video, code?: string) => `https://vimeo.com/${v.vimeo}${code ? `/${code}` : ''}`;

export class Player {
  private box: HTMLElement | null = null;
  private frame: HTMLIFrameElement | null = null;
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
    this.saved = this.positions()[video.vimeo] || 0;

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
    close.title = 'Close the video';
    close.setAttribute('aria-label', 'Close the video');
    close.addEventListener('click', () => this.close());
    head.append(el('strong', '', video.title), close);

    this.frame = document.createElement('iframe');
    this.frame.className = 'ac-theatre-frame';
    this.frame.title = video.title;
    this.frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    // Vimeo checks which site embeds a video, and the page itself sends no referrer to other sites: send the origin only.
    this.frame.referrerPolicy = 'strict-origin-when-cross-origin';
    // No top navigation: whatever the player does, it cannot take the learner away from the IDE.
    this.frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');

    const foot = el('div', 'ac-theatre-foot');
    const note = el('span', 'ac-theatre-note');
    const link = el('a', 'ac-btn', 'Open on Vimeo') as HTMLAnchorElement;
    link.target = '_blank';
    link.rel = 'noopener';
    const done = el('button', 'ac-btn ac-primary', 'I’ve watched it');
    done.addEventListener('click', () => this.finish());
    foot.append(note, link, done);
    const play = (code?: string) => {
      if (this.video !== video || !this.frame) return;
      const at = this.saved > 10 ? `#t=${Math.floor(this.saved)}s` : '';
      link.href = vimeoUrl(video, code);
      this.frame.src = `${PLAYER}/video/${video.vimeo}?${code ? `h=${code}&` : ''}dnt=1&autoplay=1&title=0&byline=0&portrait=0${at}`; // dnt: no tracking cookies
    };
    if (!video.unlisted) play();
    else
      void this.codes().then(
        (c) => (c[video.vimeo] ? play(c[video.vimeo]) : (note.textContent = 'This video is not set up in this namespace. Ask your administrator to run the installer again, or go on without it.')),
        () => (note.textContent = 'Sign in to the IDE to watch this video.'),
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
        if (!this.heard) note.textContent = 'Nothing playing? Your network may block Vimeo. Try it in a new tab, or go on without the video.';
      }, SILENT_MS),
    );
  }

  close(): void {
    for (const t of this.timers) clearTimeout(t); // clears intervals too
    this.timers = [];
    this.box?.remove();
    this.box = this.frame = this.video = null;
  }

  private finish(): void {
    const { video, onWatched } = this;
    if (!video) return;
    this.remember(video.vimeo, 0);
    this.close();
    onWatched();
  }

  private subscribe(): void {
    for (const value of ['timeupdate', 'ended']) this.frame?.contentWindow?.postMessage(JSON.stringify({ method: 'addEventListener', value }), PLAYER);
  }

  private receive(e: MessageEvent): void {
    if (!this.video || e.origin !== PLAYER || e.source !== this.frame?.contentWindow) return;
    let m: any = e.data;
    try {
      if (typeof m === 'string') m = JSON.parse(m);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.event === 'ready') return this.subscribe();
    this.heard = true;
    const at = Number(m.data?.seconds);
    // The player answers to both its old and its new event names.
    if ((m.event === 'playProgress' || m.event === 'timeupdate') && at > 0 && Math.abs(at - this.saved) >= 5) {
      this.saved = at;
      this.remember(this.video.vimeo, at);
    }
    if (m.event === 'ended' || m.event === 'finish') this.finish();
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
