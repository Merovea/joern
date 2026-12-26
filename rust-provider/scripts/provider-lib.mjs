export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function isSortedUniqueStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] < item);
}

export function isPositiveUniqueInts(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => Number.isInteger(item) && item > 0) && new Set(value).size === value.length;
}

export function fieldKeysEqual(value, expectedKeys) {
  return isPlainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expectedKeys].sort());
}

export function providerRequiredChecks(provider) {
  return (provider.checks ?? []).map((check) => check.displayName);
}

export function lanePath(config, lane, field) {
  return config?.lanes?.[lane]?.[field];
}
