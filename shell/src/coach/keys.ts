/**
 * API keys and tokens stay out of everything the coach sends to its model: the chat, the IDE snapshot (a key pasted into
 * code, or into a dialog field that is not marked as secret) and the lab text. The patterns are those of common providers
 * and of Vantiq's own access tokens; a long random word that is none of these passes. In JSON a key at the start of a line
 * follows the letter of a "\n". Inspect.resource on the server has the same patterns.
 */
const KEY = /(?:(?<=\\[nrt])|\b)(?:sk-[\w-]{16,}|tvly-[\w-]{16,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|gh[pousr]_\w{30,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|[\w-]{43}=(?![\w=]))/g;

export const hideKeys = (text: string): string => text.replace(KEY, '(hidden)');

export const hasKey = (text: string): boolean => hideKeys(text) !== text;
