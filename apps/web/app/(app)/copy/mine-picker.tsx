import Link from "next/link";
import { LiveFilter } from "@/components/app/live-filter";
import type { MyListing } from "@/lib/copy";

/** Your Allegro offers and shop products, closest names first, filtered as you type. */
export function MinePicker({ list, chosen, href, verb }: { list: MyListing[]; chosen?: string; href: (v: string) => string; verb: string }) {
  return (
    <>
      <LiveFilter scope="cp-mine-list" placeholder="Filter your listings by name" choices={[{ attr: "ch", label: "Allegro and shop", values: [...new Set(list.map((m) => m.channel))].map((v) => ({ value: v, label: v === "allegro" ? "Allegro" : "Shop" })) }]} />
      <table className="t cp-picklist cp-scroll" id="cp-mine-list">
        <tbody>{list.slice(0, 1000).map((m) => {
          const v = `${m.channel}:${m.id}`;
          return (
            <tr key={v} data-search={m.name} data-ch={m.channel} className={chosen === v ? "cp-chosen" : undefined}>
              <td style={{ textAlign: "left" }}>{m.name}</td>
              <td><span className="tag">{m.channel === "allegro" ? "Allegro" : "Shop"}</span></td>
              <td className="num tabnum">{m.price !== null ? `${m.price} zł` : "—"}</td>
              <td className="num">{chosen === v ? <b>Chosen</b> : <Link className="btn btn-sm" href={href(v)}>{verb}</Link>}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </>
  );
}
