export const PLAIN_WORDS: readonly string[] = [
  "acorn", "alarm", "almond", "anchor", "angel", "ankle", "apple", "apron",
  "attic", "autumn", "baby", "bacon", "balloon", "bamboo", "banjo", "banner",
  "battle", "bedroom", "biscuit", "bison", "blanket", "blender", "blizzard", "blossom",
  "bonfire", "breakfast", "brownie", "button", "cabbage", "cabin", "cactus", "camel",
  "camping", "campus", "candle", "canvas", "carbon", "cargo", "carpet", "carrot",
  "cedar", "chapter", "cheetah", "cherry", "chestnut", "chicken", "chimney", "circus",
  "closet", "clover", "collar", "comet", "concert", "cookie", "copper", "corner",
  "costume", "cottage", "cracker", "crayon", "cricket", "crystal", "cupcake", "curry",
  "curtain", "cushion", "denim", "dentist", "diamond", "dolphin", "dragon", "engine",
  "fabric", "farmhouse", "flashlight", "folder", "football", "forest", "fossil", "freezer",
  "garage", "garlic", "giraffe", "glasses", "glitter", "golden", "guitar", "harvest",
  "helmet", "homework", "hoodie", "hotel", "igloo", "island", "jelly", "journal",
  "jungle", "kayak", "kettle", "keyboard", "kingdom", "kitten", "lagoon", "lantern",
  "laundry", "leather", "lemon", "linen", "lion", "lipstick", "lizard", "lobster",
  "lotus", "magnet", "mailbox", "mansion", "maple", "market", "mattress", "meadow",
  "meatball", "melon", "midnight", "milkshake", "mirror", "moonlight", "motor", "mountain",
  "muffin", "mushroom", "music", "napkin", "necklace", "nectar", "noodle", "oatmeal",
  "office", "olive", "onion", "orange", "ostrich", "palace", "pancake", "paper",
  "parcel", "passport", "pasta", "pastry", "pavement", "peacock", "pebble", "pencil",
  "pickle", "picnic", "picture", "pillow", "pirate", "pizza", "planet", "plastic",
  "popcorn", "porridge", "project", "pumpkin", "puppet", "purple", "raccoon", "railway",
  "rainbow", "ranger", "reindeer", "ribbon", "river", "robot", "rocket", "saddle",
  "salad", "salmon", "scarecrow", "science", "scooter", "seagull", "seashell", "season",
  "secret", "shoelace", "signal", "silver", "skateboard", "slipper", "snowflake", "snowman",
  "sofa", "sparkle", "sparrow", "spinach", "spiral", "squirrel", "stable", "starfish",
  "station", "sticker", "stocking", "sugar", "suitcase", "sunlight", "sunset", "surprise",
  "sweater", "taco", "tadpole", "teapot", "teaspoon", "temple", "tennis", "textbook",
  "thunder", "ticket", "tiger", "timber", "toothbrush", "tractor", "traffic", "trailer",
  "treasure", "trolley", "trumpet", "turkey", "twilight", "velvet", "village", "wallet",
  "walnut", "wardrobe", "wedding", "whisper", "window", "winter", "workshop", "zebra",
];

export const RANDOM_WORDS = 3;

export interface Spoken {
  readonly word: string;
  readonly sound: string;
}

const LETTERS_FOR_A_SLIP = 4;

/** @throws {never} */
export function newWords(count: number): readonly string[] {
  const left = [...PLAIN_WORDS];
  return Array.from(crypto.getRandomValues(new Uint32Array(count)), (number) => left.splice(number % left.length, 1)[0] ?? "");
}

/** @throws {never} */
export function sentenceWith(words: readonly string[]): string {
  return `My name is my own, this is my voice, and I agree that Bluebox makes a copy of it. My words are ${words.join(", ")}.`;
}

const SOUNDS = [
  [/^kn/, "n"],
  [/^wr/, "r"],
  [/ph/g, "f"],
  [/gh/g, ""],
  [/t?ch|sh/g, "j"],
  [/th/g, "t"],
  [/qu/g, "kw"],
  [/c(?=[eiy])/g, "s"],
  [/x/g, "ks"],
  [/(?<=[a-z])e$/, ""],
  [/(?<=[aeiou])[wy]/g, "a"],
  [/h/g, ""],
  [/[bpvfw]/g, "b"],
  [/[dt]/g, "t"],
  [/[ckgq]/g, "k"],
  [/[sz]/g, "s"],
  [/[aeiouy]+/g, "a"],
  [/(.)\1+/g, "$1"],
] as const;

/** @throws {never} */
export function spoken(word: string): Spoken {
  return { word, sound: SOUNDS.reduce((sound, [letters, plain]) => sound.replace(letters, plain), word) };
}

/** @throws {never} */
function isOneSlipApart(one: string, other: string): boolean {
  const longest = Math.max(one.length, other.length);
  if (longest - Math.min(one.length, other.length) > 1) return false;
  let same = 0;
  while (same < longest && one[same] === other[same]) same += 1;
  return one.slice(same + (one.length === longest ? 1 : 0)) === other.slice(same + (other.length === longest ? 1 : 0));
}

/** @throws {never} */
function isNearly(one: string, other: string): boolean {
  return one === other || (Math.min(one.length, other.length) >= LETTERS_FOR_A_SLIP && isOneSlipApart(one, other));
}

/** @throws {never} */
export function soundsLike(one: Spoken, other: Spoken): boolean {
  return one.sound === other.sound || isNearly(one.word, other.word) || isNearly(one.sound, other.sound);
}

const LISTED: readonly Spoken[] = PLAIN_WORDS.map(spoken);

/** @throws {never} */
export function listWordOf(heard: string): string | undefined {
  if (PLAIN_WORDS.includes(heard)) return heard;
  const { word, sound } = spoken(heard);
  const [found, another] = LISTED.filter((each) => each.sound === sound || isNearly(each.word, word));
  return another === undefined ? found?.word : undefined;
}
