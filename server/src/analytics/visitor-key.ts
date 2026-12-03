import { createHmac } from "node:crypto";

function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * A stable-within-a-day, non-reversible visitor key. The IP and user agent are
 * inputs only; neither is stored, logged or returned.
 */
export function dailyVisitorKey(input: {
  secret: string;
  projectId: string;
  ip: string;
  userAgent: string;
  date?: Date;
}): string {
  const message = `${input.projectId}|${input.ip}|${input.userAgent}|${utcDate(input.date ?? new Date())}`;
  return createHmac("sha256", input.secret).update(message).digest("hex");
}
