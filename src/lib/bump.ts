import type { ClientReport } from "./types";

/**
 * Phone number as WhatsApp wants it in a wa.me link: digits only, with the country code.
 * A local number (starting 0) gets the country from the client's currency: GBP 44, EUR 353.
 */
export function waNumber(phone: string | undefined, currency = "GBP"): string | null {
  if (!phone) return null;
  let d = phone.trim().replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = ({ GBP: "44", EUR: "353" }[currency] ?? "44") + d.slice(1);
  return d.length >= 8 ? d : null;
}

export function whatsappLink(text: string, phone?: string | null): string {
  return `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`;
}

/** What the client hasn't done with this week's leads. */
export function leadWork(r: ClientReport) {
  const waiting = r.leadsToAction;
  const noReply = r.speed ? r.speed.noReply : waiting.filter((l) => l.firstReplyMins === null).length;
  const replied = r.speed ? r.speed.replied : null;
  return {
    leads: r.speed?.leads ?? null,
    waiting: waiting.length,
    noReply,
    replied,
    within5: r.speed?.within5 ?? null,
    stuck: r.staleDeals.length,
  };
}

/** The WhatsApp message that nudges the client to work their leads, in the agency's voice. */
export function bumpMessage(r: ClientReport, link: string): string {
  const w = leadWork(r);
  const name = r.client.contactName?.trim().split(/\s+/)[0];
  const first = name ? name[0].toUpperCase() + name.slice(1) : undefined;
  const hey = first ? `Hey ${first}!!` : "Hey!!";
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const stuck =
    w.stuck >= 3 ? `\n\nThere's also ${plural(w.stuck, "deal", "deals")} that haven't moved in 2+ weeks, they're on the same page too.` : "";

  if (w.noReply > 0) {
    const slow = w.within5 != null && w.within5 < 0.5 ? `, and only ${Math.round(w.within5 * 100)}% were answered within 5 minutes` : "";
    const got = w.leads ? `You got ${plural(w.leads, "new lead", "new leads")}, but ` : "";
    return (
      `${hey}\n\nJust went through your leads from the last 7 days.\n\n` +
      `${got}${plural(w.noReply, "still hasn't", "still haven't")} had any reply${slow}.\n\n` +
      `They're all here, you can call or WhatsApp them straight from the list:\n${link}` +
      stuck +
      `\n\nThe faster they hear from you, the more of them book in. Can you get through these today?\n\nLet me know please 🤝`
    );
  }
  if (w.waiting > 0) {
    return (
      `${hey}\n\nJust went through your leads from the last 7 days.\n\n` +
      `Everyone got a reply, nice one, but ${plural(w.waiting, "lead still hasn't", "leads still haven't")} booked in.\n\n` +
      `They're all here, you can call or WhatsApp them straight from the list:\n${link}` +
      stuck +
      `\n\nCan you give these a call today?\n\nLet me know please 🤝`
    );
  }
  return (
    `${hey}\n\nJust went through your leads from the last 7 days, every one has been replied to and booked in or moved on.` +
    (w.stuck >= 3 ? `\n\nOnly thing left is ${plural(w.stuck, "deal", "deals")} that haven't moved in 2+ weeks:\n${link}` : "") +
    `\n\nGreat work, keep it up 🤝`
  );
}
