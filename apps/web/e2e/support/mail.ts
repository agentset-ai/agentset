/** Reading login emails captured by the fakes server (Resend). */
import { eventually, fakes } from "../fakes/client";

const decode = (html: string) =>
  html
    .replaceAll("&amp;", "&")
    .replaceAll("&#x2F;", "/")
    .replaceAll("&#47;", "/");

/** The newest email to `to` whose subject matches. */
export const latestEmail = async (to: string, subject: RegExp) => {
  const mails = await eventually(async () =>
    (await fakes.emails(to)).filter((m) => subject.test(m.subject)),
  );
  const mail = mails.at(-1);
  if (!mail) throw new Error(`no email to ${to} matching ${subject}`);
  return mail;
};

export const loginCode = async (to: string) => {
  const mail = await latestEmail(to, /login code/i);
  const code = /\b(\d{6})\b/.exec(mail.text || mail.html)?.[1];
  if (!code) throw new Error("no 6-digit code in the login email");
  return code;
};

export const magicLink = async (to: string) => {
  const mail = await latestEmail(to, /login link/i);
  const href = /href="([^"]*\/magic-link\/verify[^"]*)"/.exec(mail.html)?.[1];
  if (!href) throw new Error("no magic link in the login email");
  return decode(href);
};
