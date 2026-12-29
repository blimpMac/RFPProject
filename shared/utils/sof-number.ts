export const SOF_NUMBER_FORMAT_MESSAGE = 'Use PRF-12345 or SOF-12345.';

export const normalizeSofNumber = (value: string) =>
  value.trim().toUpperCase().replace(/\s+/gu, '');

export const isValidSofNumber = (value: string) =>
  /^(?:(?:PRF|SOF)-[0-9]{5}|SOF[0-9]+)$/u.test(normalizeSofNumber(value));
