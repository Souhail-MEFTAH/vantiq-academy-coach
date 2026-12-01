/** Where the shell is installed. The shell is served from /ui/docs/NS/<namespace>/academy/coach/index.html. */
const m = location.pathname.match(/\/ui\/docs\/NS\/([^/]+)\//);

/** The namespace the Academy kit is installed in (Coach.turn and Progress live there). */
export const ACADEMY_NS: string = m ? decodeURIComponent(m[1]) : new URLSearchParams(location.search).get('ns') || '';
export const IDE_PATH = '/ui/ide/index.html';
export const COACH_PROC = 'com.vantiq.academy.Coach.turn';
export const STORAGE_PREFIX = 'vantiqAcademy.v1';

/** Lesson authors open the page with ?author=1 to get the recorder. */
export const AUTHOR_MODE = new URLSearchParams(location.search).has('author');
