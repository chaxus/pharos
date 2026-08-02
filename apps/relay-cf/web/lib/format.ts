/**
 * Relative time and string shortening.
 *
 * Both live in ranuts now — `formatRelative` wraps `Intl.RelativeTimeFormat` and adds the
 * compact `5m` / `3h` style it does not provide, and `truncate` keeps the tail of a path
 * with `position: 'start'`. This file exists only so the import path stays local.
 */
export { formatRelative, truncate } from 'ranuts/utils';
