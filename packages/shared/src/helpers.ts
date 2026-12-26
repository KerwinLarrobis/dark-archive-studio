export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

export const ensureArray = <T>(value: T | T[] | undefined): T[] => {
  if (Array.isArray(value)) {
    return value;
  }

  return value === undefined ? [] : [value];
};

export const toRelativePath = (value: string): string => value.replace(/\\/g, "/");

export const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
