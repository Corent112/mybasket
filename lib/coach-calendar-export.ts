type ExportEvent = {
  id: string;
  type: string;
  title: string;
  date: string;
  time?: string;
  endTime?: string;
  eventCategory?: string | null;
};

const parisClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function utcStamp(date: Date) {
  return date.toISOString().replace(/[-:]|\.\d{3}/g, "");
}

function parisTimeToUtc(date: string, time: string) {
  const local = Date.parse(date + "T" + time + ":00Z");
  let instant = local;
  for (let attempt = 0; attempt < 2; attempt++) {
    const parts = Object.fromEntries(parisClock.formatToParts(instant).map(({ type, value }) => [type, value]));
    const represented = Date.parse(parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute + ":" + parts.second + "Z");
    instant += local - represented;
  }
  return utcStamp(new Date(instant));
}

function escapeText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/[,;]/g, "\\$&");
}

function foldLine(line: string) {
  const encoder = new TextEncoder();
  let length = 0;
  let folded = "";
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (length + size > 75) {
      folded += "\r\n ";
      length = 1;
    }
    folded += char;
    length += size;
  }
  return folded;
}

export function coachCalendarIcs(events: ExportEvent[]) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MyBasket//Calendrier coach//FR", "CALSCALE:GREGORIAN", "X-WR-CALNAME:MyBasket"];
  const stamp = utcStamp(new Date());
  for (const event of events) {
    if (!["match", "entrainement", "tournoi"].includes(event.type) || event.eventCategory === "health" || event.eventCategory === "school") continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(event.date)) continue;
    lines.push("BEGIN:VEVENT", "UID:" + escapeText(event.id) + "@mybasket.fr", "DTSTAMP:" + stamp);
    if (event.time) {
      lines.push("DTSTART:" + parisTimeToUtc(event.date, event.time));
      if (event.endTime && event.endTime > event.time) lines.push("DTEND:" + parisTimeToUtc(event.date, event.endTime));
    } else {
      lines.push("DTSTART;VALUE=DATE:" + event.date.replace(/-/g, ""));
    }
    lines.push("SUMMARY:" + escapeText(event.title), "END:VEVENT");
  }
  return [...lines, "END:VCALENDAR", ""].map(foldLine).join("\r\n");
}

export function downloadCoachCalendar(events: ExportEvent[]) {
  const url = URL.createObjectURL(new Blob([coachCalendarIcs(events)], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "mybasket-agenda.ics";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
