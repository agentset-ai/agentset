export type CursorPayload = {
  id: string;
  createdAt: Date;
};

const isomorphicEncode = (s: string) => {
  if (typeof Buffer === "undefined") return btoa(s);
  return Buffer.from(s).toString("base64");
};

const isomorphicDecode = (s: string) => {
  if (typeof Buffer === "undefined") return atob(s);
  return Buffer.from(s, "base64").toString("utf8");
};

// opaque cursor helpers
export const encodeCursor = (c: CursorPayload) => {
  const str = `${c.id}:${c.createdAt.getTime()}`;
  return isomorphicEncode(str);
};

export const decodeCursor = (s: string): CursorPayload => {
  const str = isomorphicDecode(s);
  const [id, createdAt] = str.split(":");
  const date = new Date(Number(createdAt));

  // NaN and out-of-range times (`1e20`, `Infinity`) are invalid dates
  if (!id || !createdAt || isNaN(date.getTime()))
    throw new Error("Invalid cursor");

  return { createdAt: date, id };
};

/** Whether `s` decodes to a cursor (the pagination schema checks it, B-13). */
export const isCursor = (s: string) => {
  try {
    decodeCursor(s);
    return true;
  } catch {
    return false;
  }
};
