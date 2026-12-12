// Small logging helper so every module logs with the same prefix and can be filtered in DevTools.
const PREFIX = '[LayerForge]';

export function createLogger(area) {
  const tag = `${PREFIX} ${area}:`;
  return {
    info: (...args) => console.info(tag, ...args),
    warn: (...args) => console.warn(tag, ...args),
    error: (...args) => console.error(tag, ...args),
  };
}
