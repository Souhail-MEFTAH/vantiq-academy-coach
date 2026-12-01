/** Where the shell is installed. The shell is served from /ui/docs/NS/<namespace>/academy/coach/index.html. */
const m = location.pathname.match(/\/ui\/docs\/NS\/([^/]+)\//);

/** The namespace the Academy kit is installed in (Coach.turn and Progress live there). */
export const ACADEMY_NS: string = m ? decodeURIComponent(m[1]) : new URLSearchParams(location.search).get('ns') || '';
/**
 * The framed IDE. `?locale=ja` (or zh-CN...) on the coach page is passed on, so authors can check lessons in the
 * IDE's other languages without changing anyone's settings; learners normally get their browser's language.
 */
const LOCALE = new URLSearchParams(location.search).get('locale') || '';
export const IDE_PATH = `/ui/ide/index.html${/^[a-z]{2}(-[A-Za-z]{2})?$/.test(LOCALE) ? `?locale=${LOCALE}` : ''}`;
export const COACH_PROC = 'com.vantiq.academy.Coach.turn';
export const STORAGE_PREFIX = 'vantiqAcademy.v1';

/** Lesson authors open the page with ?author=1 to get the recorder. */
export const AUTHOR_MODE = new URLSearchParams(location.search).has('author');
