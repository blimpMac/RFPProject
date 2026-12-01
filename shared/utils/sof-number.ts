export const SOF_NUMBER_FORMAT_MESSAGE = 'Enter a valid SOF#.';

export const normalizeSofNumber = (value: string) =>
  value.trim().toUpperCase().replace(/\s+/gu, '');

export const isValidSofNumber = (value: string) =>
  /^SOF[0-9]+$/u.test(normalizeSofNumber(value));
