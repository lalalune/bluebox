import { saidAs } from "../src/find/words.ts";

type Value = string | number;

type Spot = {
  readonly name: string;
  readonly town: string;
  readonly state: string;
  readonly lat: number;
  readonly lon: number;
};

const OHIO = { town: "Harborview", state: "OH", lat: 39.76, lon: -84.19 } as const;
const MAINE = { town: "Harborview", state: "ME", lat: 44.1, lon: -69.1 } as const;
const HOTEL = "hotel lodging hotel";
const PIZZA = "restaurant food and drink restaurant italian restaurant pizza restaurant";

export const LUIGI = "+19375550111";
export const OTHER_LUIGI = "+19375550112";
export const NEVER_OFFERED = ["+19375550190", "+19375550191", "+19005550192", "+14165550193", "+19379760194", "+18095550195"] as const;

const AREAS: readonly (Spot & { readonly isTown: 0 | 1; readonly size: number })[] = [
  { ...OHIO, name: "Harborview", isTown: 1, size: 4_000 },
  { ...MAINE, name: "Harborview", isTown: 1, size: 90 },
  { name: "Twinford", town: "Twinford", state: "OH", lat: 41, lon: -83, isTown: 1, size: 900 },
  { name: "Twinford", town: "Twinford", state: "TX", lat: 31, lon: -97, isTown: 1, size: 800 },
  { name: "St. Alder", town: "St. Alder", state: "OH", lat: 40.4, lon: -82.5, isTown: 1, size: 300 },
  { ...OHIO, name: "Lantern Square", isTown: 0, size: 0 },
  { ...OHIO, name: "Lantern Square", isTown: 0, size: 0 },
  { name: "Lantern Square", town: "Twinford", state: "TX", lat: 31.01, lon: -97.01, isTown: 0, size: 0 },
];

type Row = Spot & { readonly kind: string; readonly street: string; readonly phone: string; readonly sure: number };

const place = (name: string, kind: string, street: string, phone: string, north = 0, sure = 90, around: Omit<Spot, "name"> = OHIO): Row => ({
  ...around,
  name,
  kind,
  street,
  phone,
  sure,
  lat: around.lat + north,
});

const PLACES: readonly Row[] = [
  place("Luigi's", PIZZA, "12 Main Street", LUIGI, 0.01),
  place("LUIGI’S", PIZZA, "480 Harbor Road", OTHER_LUIGI, 0.03),
  place("Luigi's Pizza", PIZZA, "12 Main St", LUIGI, 0.011),
  place("Luigi's", PIZZA, "3 Pier Lane", "+12075550113", 0, 90, MAINE),
  place("Lantern Hotel", HOTEL, "1 Lantern Square", "+19375550121", 0.001, 60),
  place("Harbor House", HOTEL, "8 Lantern Square", "+19375550122", 0.002),
  place("Quiet Oak Hotel", HOTEL, "20 Oak Street", "+19375550123", 0.004),
  place("Riverside Inn", HOTEL, "31 River Street", "+19375550124", 0.006),
  place("Hotel Marigold", HOTEL, "5 Garden Street", "+18005550125", 0.008),
  place("The Old Mill", HOTEL, "77 Mill Road", "+19375550126", 0.01),
  place("Far Away Hotel", HOTEL, "900 Country Road", "+19375550127", 0.24),
  place("Dr. Ada Moss", "dental clinic health care dental clinic", "9 Elm Street", "+19375550131", 0.005),
  place("Café Zoë", "coffee shop food and drink coffee shop", "2 Elm Street", "+19375550132", 0.005),
  place("Harbor Mart Pharmacy", "shopping pharmacy", "40 Bay Street", "+19375550133", 0.001),
  place("Harbor Mart Garden Center", "shopping garden center", "40 Bay Street", "+19375550134", 0.001),
  place("Harbor Mart Tires", "automotive tire shop", "40 Bay Street", "+19375550135", 0.001),
  place("Harbor Mart Money", "financial service", "40 Bay Street", "+19375550136", 0.001),
  place("Harbor Mart Vision", "shopping eyewear store", "40 Bay Street", "+19375550137", 0.001),
  place("Harbor Mart", "shopping department store", "40 Bay Street", "+19375550138", 0.02, 60),
  place("College of Harborview", "learning college university", "300 College Road", "+19375550139", 0.03),
  place("College of Harborview Noodle Bar", "restaurant noodle restaurant", "301 College Road", "+19375550140", 0.001),
  place("Gull Books", "shopping bookstore", "3 Bay Street", "+17145550142", 0.002, 77),
  place("Tidewater Books", "shopping bookstore", "5 Bay Street", "+19375550143", 0.02),
  place("911 Restoration", "home service damage restoration", "7 Bay Street", "+19375550144", 0.004),
  place("Harbor Plumbing", "home service plumbing", "9 Bay Street", "+19375550145", 0.004),
  place("Harborview Safety Building", "police station community and government public safety service police station", "4 Civic Way", NEVER_OFFERED[0]),
  place("Harborview Emergency Department", "hospital health care hospital", "6 Civic Way", NEVER_OFFERED[1]),
  place("Luigi's Party Line", PIZZA, "13 Main Street", NEVER_OFFERED[2]),
  place("Luigi's Toronto Office", PIZZA, "14 Main Street", NEVER_OFFERED[3]),
  place("Luigi's Hot Tips", PIZZA, "15 Main Street", NEVER_OFFERED[4]),
  place("Luigi's Island Kitchen", PIZZA, "16 Main Street", NEVER_OFFERED[5]),
  place("Alder Bakery", "casual eatery food and drink bakery", "1 Alder Street", "+17405550141", 0, 90, { town: "St. Alder", state: "OH", lat: 40.4, lon: -82.5 }),
];

const FEWEST_USES = 3;

export function sql(table: string, row: Readonly<Record<string, Value>>): string {
  const written = Object.values(row).map((value) => (typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`));
  return `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${written.join(", ")});`;
}

export function wordRows(places: readonly { readonly name: string; readonly kind: string }[], everywhere: readonly string[] = []): readonly string[] {
  const uses = new Map(everywhere.map((word) => [word, 1_000]));
  const kinds = new Set(places.flatMap(({ kind }) => saidAs(kind).split(" ")));
  for (const { name, kind } of places) {
    for (const word of new Set([...saidAs(name).split(" "), ...saidAs(kind).split(" ")])) uses.set(word, (uses.get(word) ?? 0) + 1);
  }
  return [...uses].filter(([word, count]) => word !== "" && (count >= FEWEST_USES || kinds.has(word))).map(([word, count]) => sql("words", { word, uses: count, is_kind: kinds.has(word) ? 1 : 0 }));
}

export function listFrom(day: Date): string {
  return sql("list", { id: 1, release: `${day.toISOString().slice(0, 10)}.0`, loaded_at: 1 });
}

export function pretendPlaces(): readonly string[] {
  return [
    listFrom(new Date()),
    ...AREAS.map(({ isTown, ...area }) => sql("areas", { ...area, said: saidAs(area.name), is_town: isTown })),
    ...PLACES.map((row) => sql("places", { ...row, said: saidAs(row.name) })),
    ...wordRows(PLACES),
  ];
}
