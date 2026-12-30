export function calendarOccurrenceDates(start: string, end: string, rule: "weekly" | "biweekly" | "monthly") {
  const first = new Date(start + "T00:00:00Z");
  const until = new Date(end + "T00:00:00Z");
  const dates: string[] = [];
  for (let index = 0; index <= 180; index++) {
    const date = new Date(first);
    if (rule === "monthly") {
      const month = first.getUTCMonth() + index;
      const lastDay = new Date(Date.UTC(first.getUTCFullYear(), month + 1, 0)).getUTCDate();
      date.setUTCMonth(month, Math.min(first.getUTCDate(), lastDay));
    } else {
      date.setUTCDate(first.getUTCDate() + index * (rule === "weekly" ? 7 : 14));
    }
    if (!(date <= until)) break;
    if (index === 180) throw new Error("La série peut contenir jusqu’à 180 événements.");
    dates.push(date.toISOString().slice(0, 10));
  }
  if (dates.length < 2) throw new Error("Éloigne la date de fin pour inclure au moins une répétition.");
  return dates;
}
