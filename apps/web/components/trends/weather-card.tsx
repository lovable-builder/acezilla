import { weatherAdvice, type WeatherDay } from "@acezilla/models";

/** The heat forecast for fan niches: what to do with the budget now, and the next 14 days as small bars. */
export function WeatherCard({ days, today, niches }: { days: WeatherDay[]; today: string; niches: string[] }) {
  if (!days.length) return null;
  const a = weatherAdvice(days, today);
  const ahead = days.filter((d) => d.date >= today);
  const top = Math.max(30, ...ahead.map((d) => d.max));
  return (
    <section className={`card${a.action === "raise" || a.action === "keep_high" ? " az-callout" : ""}`}>
      <div className="az-card-head"><h3>Weather for {niches.join(", ")}</h3><small className="muted">Open-Meteo forecast, 6 biggest cities</small></div>
      <p style={{ margin: "0 0 10px" }}>{a.action === "raise" || a.action === "keep_high" ? <b>{a.text}</b> : a.text}</p>
      <div className="wx-bars" aria-label="Highest temperature per day, next 14 days">
        {ahead.map((d) => (
          <div key={d.date} className={`wx-day${d.max >= 27 ? " hot" : ""}`} title={`${d.date}: ${d.max} °C`}>
            <i style={{ height: `${Math.max(6, (Math.max(0, d.max) / top) * 60)}px` }} />
            <b className="tabnum">{Math.round(d.max)}°</b>
            <small className="muted tabnum">{d.date.slice(8)}</small>
          </div>
        ))}
      </div>
    </section>
  );
}
