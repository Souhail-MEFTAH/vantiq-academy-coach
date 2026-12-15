/** Where the shell is installed. The shell is served from /ui/docs/NS/<namespace>/coach/index.html. */
const m = location.pathname.match(/\/ui\/docs\/NS\/([^/]+)\//);

/**
 * The namespace Vantiq Coach is installed in (Coach.turn and Progress live there). The product was first called Vantiq
 * Academy: the package com.vantiq.academy, the project, the secrets and the storage keys keep that name, because
 * renaming them would lose learners' progress and the audit log.
 */
export const COACH_NS: string = m ? decodeURIComponent(m[1]) : new URLSearchParams(location.search).get('ns') || '';
/**
 * The framed IDE, in the coach's language (i18n.ts LANGUAGES: Vantiq ships the IDE in Japanese, not in Korean, which
 * shows it in English). `?locale=ja` (or zh-CN...) on the coach page overrides it, so authors can check lessons in the
 * IDE's other languages without changing anyone's settings.
 */
const LOCALE = new URLSearchParams(location.search).get('locale') || '';
export const idePath = (locale: string): string => {
  const l = LOCALE || locale;
  return `/ui/ide/index.html${/^[a-z]{2}(-[A-Za-z]{2})?$/.test(l) ? `?locale=${l}` : ''}`;
};
export const COACH_PROC = 'com.vantiq.academy.Coach.turn';
export const STORAGE_PREFIX = 'vantiqAcademy.v1';

/** Lesson authors open the page with ?author=1 to get the recorder. */
export const AUTHOR_MODE = new URLSearchParams(location.search).has('author');
