import { isOneSlipAway, shortFormsNear, type Word } from "./words.ts";

const MOST_WORDS = 12;
const LONGEST_PHRASE = 3;
const HERE =
  /\b(?:near|neer|nearest to|around|close to|closest to|next to|by|from)\s?(?:me+|here|us(?!\s+bank)|my\s+(?:house|home|place|work|office|location|area|hotel|job|apartment|school|town|city|neighborhood))\b|\bnear\s?by\b|\baround here\b|\bin\s+(?:my|the|this)\s+(?:area|town|city|neighborhood)\b|\bin town\b|\bclose by\b|^(?:my )?local\b(?=\s+\S)/gi;
const FILLERS: ReadonlySet<string> = new Set(
  `a an some any my me i im ive id we us our you your u can could would will please pls plz thanks thank find get give show tell call calling dial ring need needs want wanna gotta would like looking lookin look search
searching for to up is are there theres what whats which wheres where who whos that this with on at in by near around close next from it its good best great nice decent cheap cheapest cheaper affordable nearest closest
open opened downtown emergency now today tonight tomorrow right still late hours 24 hr hrs hour 247 place places spot spots somewhere someplace someone somebody anyone anybody something help has have had does do sell sells table reservation reservations appointment hey hi hello ok okay so really just number numbers contact info asap
or outside inside`.split(/\s+/),
);
const NUMBER_OF = /\b(?:tele|cell)?phone (?:number|no|num|nr)\b|\bphone (?=(?:number )?(?:for|of)\b)|\b(?:number|digits) (?=(?:for|of|to)\b)/gi;
const FOR_SOME = /\bfor (?:\d{1,2}|one|two|three|four|five|six|seven|eight|ten|twelve|me|us)(?: (?:people|persons|adults|guests))?(?= |$)/gi;
const ORDINALS: Readonly<Record<string, string>> = {
  "1st": "first", "2nd": "second", "3rd": "third", "4th": "fourth", "5th": "fifth", "6th": "sixth", "7th": "seventh", "8th": "eighth", "9th": "ninth", "10th": "tenth",
  st: "street", ave: "avenue", blvd: "boulevard", rd: "road", hwy: "highway", pkwy: "parkway", sq: "square", center: "centre", theater: "theatre",
};
const STREETS: ReadonlySet<string> = new Set("st ave blvd rd hwy pkwy dr drive ln lane ct court way pl pike".split(" "));
const EVERYDAY: ReadonlyMap<string, readonly string[]> = new Map(
  `cab,taxicab,taxi cab: taxi
cinema,movie,movies: movie theater, drive in theater, cinema
cleaner,cleaners: cleaning, dry cleaning
dry cleaner,dry cleaners: dry cleaning, laundry
laundromat,washateria,coin laundry: laundromat
laundry: laundry, laundromat
chevy: chevrolet
vw: volkswagen
dentist,teeth cleaning,tooth doctor: dental, dentist
kids dentist,childrens dentist,pediatric dentist: pediatric dentist, dental, dentist
braces: orthodontics, orthodontist
doctor,doctors,physician,md: doctors office, family practice, internal medicine, primary care
family doctor,primary care doctor,general doctor,regular doctor: family practice, doctors office, primary care, internal medicine
pediatrician,kids doctor,childrens doctor,baby doctor,child doctor: pediatric, pediatrician, pediatrics
eye doctor,eye exam,optometrist,optician: optometry, eye care, ophthalmology, eyewear
glasses,eyeglasses: eyewear, optometry, optical
skin doctor,dermatologist: dermatology
foot doctor,podiatrist: podiatry, foot
heart doctor,cardiologist: cardiology, heart
womens doctor,gynecologist,obgyn,ob gyn,gyno: obstetrics, gynecology
ear doctor,ent,ear nose throat: ear nose
bone doctor,orthopedist: orthopedic, orthopedics
chiropractor: chiropractic
therapist,counselor,shrink,psychologist: counseling, psychology, psychotherapy, mental health, behavioral
psychiatrist: psychiatry
physical therapist: physical therapy
drugstore,drug store,pharmacy,farmacy: pharmacy, drugstore
urgent care,walk clinic: urgent care, medical clinic
vet,vets,veterinarian,animal hospital,animal doctor,pet doctor,dog doctor: veterinarian, veterinary, animal hospital
groomer,dog groomer,pet grooming,dog grooming: pet groomer, grooming
kennel,dog boarding: boarding, kennel
garage,mechanic,car repair,auto repair,auto shop,car shop,car mechanic,auto mechanic: automotive repair, automotive service, auto repair
oil change: oil change, automotive repair, lube
body shop,auto body,collision: auto body
tire,tires,tire place: tire
muffler: muffler, automotive repair
car dealer,car dealership,car lot,dealership,cars: auto dealer
used cars,used car lot: used auto dealer
car rental,rent a car,rental car,rental cars,car hire: car rental
truck rental,moving truck: truck rental
tow,tow truck,towing: towing
gas,gas station,petrol station: gas station, fueling station
hairdresser,haircut,hair cut,hair place,hair stylist,hair: hair salon, beauty salon, barber
barber,barbershop,barber shop: barber
nails,nail place,manicure,pedicure: nail salon, nails
inn,motel: hotel, motel, inn
hotel: hotel, resort, motel
stay: hotel, lodging
lawyer,attorney: attorney, law, legal
divorce lawyer: divorce
accountant,cpa: accountant, accounting, tax service
taxes,tax guy,tax place,tax prep: tax
realtor,real estate agent: real estate
insurance guy,insurance agent: insurance
plumber: plumber, plumbing
electrician: electrician, electrical, electric
roofer,roof repair: roofing
painter: painting, painter
handyman: handyman
carpenter: carpenter, carpentry
contractor: contractor, construction
mover,movers: mover, moving
locksmith,lock smith,locked out: locksmith
exterminator,pest control,bug guy,bug spray: pest control
ac,ac repair,air conditioning,air conditioner,furnace,furnace repair,heating,heating cooling: hvac, heating, air conditioning
appliance repair: appliance repair
landscaper,lawn mowing,lawn care,yard work: landscaping, lawn, gardener
tree guy,tree removal: tree
junk removal,trash pickup,garbage: junk, garbage, waste
storage,storage unit,storage units,self storage: storage
supermarket,groceries,food store,grocery: grocery, supermarket
liquor,liquor store,booze,wine store,beer store: beer wine spirits, liquor
weed,weed store,dispensary: cannabis dispensary, dispensary
vape,vape shop,smoke shop: tobacco, vape, smoke
restaurant,food,eat,dinner,lunch,resturaunt,restaraunt,restraunt: restaurant, diner, eatery
pizza,pizzeria,pizza place: pizza, pizzeria
burger,burgers,hamburger,hamburgers: burger, hamburger
taco,tacos: taco, mexican
chinese,chinese food,chinese takeout: chinese
sushi: sushi, japanese
bbq,barbeque,barbecue,bar bq,bar que,barbque: barbecue, bbq
wings,chicken wings: chicken, wings
steak,steakhouse,steak house: steakhouse, steak
sandwich,sandwiches,subs: sandwich, delicatessen, sub
deli: deli, delicatessen
breakfast,brunch,pancakes: breakfast, brunch, pancake, diner
coffee,cafe: coffee, cafe
ice cream: ice cream, frozen yogurt
donut,donuts,doughnut,doughnuts: donut, donuts, doughnut
bakery,cake,cakes: bakery, cakes, cupcake
bar,pub,tavern: bar, pub, tavern
club,nightclub,night club: dance club, night club, nightclub
florist,flowers,flower shop: florist, floral, flower shop
jeweler: jewelry
gym,workout,work out,fitness: gym, fitness
yoga: yoga
tailor,alterations,seamstress: sewing, alterations, tailor
print shop,printing,copies,copy place: printing, printer, print
computer repair: computer repair, computer
phone store,cell phone store,phone repair,cell phone repair,phone: mobile phone, cell phone, phone
book store,bookstore: bookstore, books
bike shop,bicycle shop: bike
thrift store,thrift shop,2nd hand store,2nd hand: second hand, thrift
daycare,day care,babysitter,child care: day care, child care, preschool
nursing home,old folks home,retirement home: retirement home, nursing, assisted living
funeral home: funeral
church: church, worship
mosque: muslim, mosque
synagogue: jewish, synagogue
dmv,bmv: motor vehicles, bmv, dmv
post office,usps,mail: post office, postal service
city hall,town hall: city hall, town hall
court,courthouse: courthouse, court
bus,bus station: bus station, bus, transit
movie theater: movie theater, drive in theater, cinema
dress shop,wedding dress: bridal
notary: notary
bank: bank
atm: atm
wifi,internet: internet
bofa: bank america
mcds,mickey ds,micky ds: mcdonalds
bk: burger king
dq: dairy queen
kfc: kfc, kentucky fried
moma: moma, museum modern art`
    .split("\n")
    .flatMap((line) => {
      const [names = "", kinds = ""] = line.split(":");
      const ways = kinds.split(",").map((kind) => kind.trim());
      return names.split(",").map((name) => [name.trim(), ways] as const);
    }),
);

export interface Wanted {
  readonly keys: readonly string[];
  readonly ways: readonly (readonly string[])[];
}

/** @throws {never} */
export function isNearHere(said: string): boolean {
  return said.search(HERE) >= 0;
}

/** @throws {never} */
export function withoutHere(said: string): string {
  return said.replace(NUMBER_OF, " ").replace(FOR_SOME, " ").replace(HERE, " ").replace(/\s+/g, " ").replace(/^[\s,.?!]+|[\s,.?!]+$/g, "");
}

/** @throws {never} */
export function isFiller({ key }: Word): boolean {
  return key === "" || FILLERS.has(key);
}

/** @throws {never} */
function keysWanted(words: readonly Word[]): readonly string[] {
  const all = words.map(({ key }) => key).filter((key) => key !== "");
  const keys = words.filter((word) => !isFiller(word)).map(({ key }) => key);
  const long = keys.filter((key) => key.length > 1);
  return (long.length > 0 ? long : keys.length > 0 ? keys : all).slice(0, MOST_WORDS);
}

/** @throws {never} */
function everyday(phrase: string): readonly string[] | undefined {
  return EVERYDAY.get(phrase) ?? EVERYDAY.get(phrase.replace(/s$/, "")) ?? EVERYDAY.get(`${phrase}s`);
}

/** @throws {never} */
export function wantedIn(words: readonly Word[]): Wanted {
  const keys = keysWanted(words);
  const ways: (readonly string[])[] = [];
  for (let at = 0; at < keys.length; ) {
    const lengths = Array.from({ length: Math.min(LONGEST_PHRASE, keys.length - at) }, (_, less) => Math.min(LONGEST_PHRASE, keys.length - at) - less);
    const length = lengths.find((some) => everyday(keys.slice(at, at + some).join(" ")) !== undefined) ?? 1;
    const typed = keys.slice(at, at + length);
    ways.push([typed.map((key) => `"${key}"`).join(" AND "), ...(everyday(typed.join(" ")) ?? []).map((kind) => `"${kind}"`)]);
    at += length;
  }
  return { keys, ways };
}

/** @throws {never} */
export function everydayNear(key: string): readonly string[] {
  return [...shortFormsNear(key), ...[...EVERYDAY.keys()].filter((word) => !word.includes(" ") && isOneSlipAway(key, word))];
}

/** @throws {never} */
export function withoutStreet(words: readonly Word[]): readonly Word[] {
  const at = words.findIndex(({ key }, place) => place > 0 && STREETS.has(key));
  if (at < 0) return words;
  const start = at > 1 && /^\d+$/.test(words[at - 2]?.key ?? "") ? at - 2 : at - 1;
  return [...words.slice(0, start), ...words.slice(at + 1)];
}

/** @throws {never} */
export function isEveryday(key: string): boolean {
  return everyday(key) !== undefined;
}

/** @throws {never} */
export function inStreets(key: string): readonly string[] {
  return Object.hasOwn(ORDINALS, key) ? [key, ORDINALS[key] ?? key] : [key];
}

/** @throws {never} */
export function allOf(ways: readonly (readonly string[])[]): string {
  return ways.map((way) => `(${[...new Set(way)].map((one) => (one.includes(" AND ") ? `(${one})` : one)).join(" OR ")})`).join(" AND ");
}
