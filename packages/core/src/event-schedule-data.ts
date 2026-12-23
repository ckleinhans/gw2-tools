import type { ScheduledEvent } from "./event-timers.js";

/**
 * Fixed UTC schedule for world bosses and the major map metas that run
 * on a clock. This is static data baked into the build, not a live
 * feed: if ArenaNet moves a timer, this file needs a manual refresh.
 *
 * The official GW2 API would be the first choice for this, but its
 * /v2/events endpoint is disabled, so there is no official schedule
 * to read. This static dataset is the fallback.
 *
 * Source: Guild Wars 2 Wiki event timer data
 * (https://wiki.guildwars2.com/wiki/Event_timers), available under
 * the GNU Free Documentation License. Checked 2026-12-21.
 *
 * Times are the scheduled start of the named phase in UTC. For map
 * metas that is the headline phase (the Octovine fight, the Chak
 * Gerent), not the warm-up that fills the map beforehand, so arriving
 * a few minutes early is still the right call. Durations are rough
 * guides for the "on now" window, not promises.
 *
 * Metas that advance with each map instance's progress instead of a
 * global clock (Dragonfall, Drizzlewood Coast, the Silverwastes) are
 * deliberately absent: there is no honest fixed time to list for them.
 */

/** Bump when the schedule below is refreshed; shown on the timers page. */
export const EVENT_SCHEDULE_VERSION = "2026-12-21";

export const EVENT_CATEGORY_ORDER = [
  "World bosses",
  "Hardcore world bosses",
  "Core Tyria",
  "Heart of Thorns",
  "Path of Fire",
  "Living World",
  "Icebrood Saga",
  "End of Dragons",
  "Secrets of the Obscure",
  "Janthir Wilds",
] as const;

/** "HH:MM" starts every `stepHours` from `firstHour`, wrapping the day. */
function every(stepHours: number, firstHour: number, minute: number): string[] {
  const starts: string[] = [];
  for (let hour = firstHour; hour < 24; hour += stepHours) {
    starts.push(
      `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    );
  }
  return starts;
}

const hourly = (minute: number) => every(1, 0, minute);
const every2h = (firstHour: number, minute: number) =>
  every(2, firstHour, minute);
const every3h = (firstHour: number, minute: number) =>
  every(3, firstHour, minute);

export const SCHEDULED_EVENTS: readonly ScheduledEvent[] = [
  // World bosses: the :15/:45 slots alternate every two hours, the
  // :00/:30 slots rotate every three.
  {
    id: "svanir-shaman-chief",
    name: "Svanir Shaman Chief",
    map: "Wayfarer Foothills",
    category: "World bosses",
    startsUtc: every2h(0, 15),
    durationMinutes: 15,
  },
  {
    id: "fire-elemental",
    name: "Fire Elemental",
    map: "Metrica Province",
    category: "World bosses",
    startsUtc: every2h(0, 45),
    durationMinutes: 15,
  },
  {
    id: "great-jungle-wurm",
    name: "Great Jungle Wurm",
    map: "Caledon Forest",
    category: "World bosses",
    startsUtc: every2h(1, 15),
    durationMinutes: 15,
  },
  {
    id: "shadow-behemoth",
    name: "Shadow Behemoth",
    map: "Queensdale",
    category: "World bosses",
    startsUtc: every2h(1, 45),
    durationMinutes: 15,
  },
  {
    id: "admiral-taidha-covington",
    name: "Admiral Taidha Covington",
    map: "Bloodtide Coast",
    category: "World bosses",
    startsUtc: every3h(0, 0),
    durationMinutes: 15,
  },
  {
    id: "megadestroyer",
    name: "Megadestroyer",
    map: "Mount Maelstrom",
    category: "World bosses",
    startsUtc: every3h(0, 30),
    durationMinutes: 15,
  },
  {
    id: "the-shatterer",
    name: "The Shatterer",
    map: "Blazeridge Steppes",
    category: "World bosses",
    startsUtc: every3h(1, 0),
    durationMinutes: 15,
  },
  {
    id: "modniir-ulgoth",
    name: "Modniir Ulgoth",
    map: "Harathi Hinterlands",
    category: "World bosses",
    startsUtc: every3h(1, 30),
    durationMinutes: 15,
  },
  {
    id: "golem-mark-ii",
    name: "Golem Mark II",
    map: "Mount Maelstrom",
    category: "World bosses",
    startsUtc: every3h(2, 0),
    durationMinutes: 15,
  },
  {
    id: "claw-of-jormag",
    name: "Claw of Jormag",
    map: "Frostgorge Sound",
    category: "World bosses",
    startsUtc: every3h(2, 30),
    durationMinutes: 15,
  },

  // Hardcore bosses keep their own irregular clock, six times a day.
  {
    id: "tequatl-the-sunless",
    name: "Tequatl the Sunless",
    map: "Sparkfly Fen",
    category: "Hardcore world bosses",
    startsUtc: ["00:00", "03:00", "07:00", "11:30", "16:00", "19:00"],
    durationMinutes: 30,
  },
  {
    id: "triple-trouble",
    name: "Triple Trouble",
    map: "Bloodtide Coast",
    category: "Hardcore world bosses",
    startsUtc: ["01:00", "04:00", "08:00", "12:30", "17:00", "20:00"],
    durationMinutes: 30,
  },
  {
    id: "karka-queen",
    name: "Karka Queen",
    map: "Southsun Cove",
    category: "Hardcore world bosses",
    startsUtc: ["02:00", "06:00", "10:30", "15:00", "18:00", "23:00"],
    durationMinutes: 20,
  },

  {
    id: "ley-line-anomaly",
    name: "Ley-Line Anomaly",
    map: "Rotating core map",
    category: "Core Tyria",
    startsUtc: every2h(0, 20),
    durationMinutes: 20,
  },

  // Heart of Thorns metas run on two-hour map cycles.
  {
    id: "verdant-brink-night-bosses",
    name: "Night bosses",
    map: "Verdant Brink",
    category: "Heart of Thorns",
    startsUtc: every2h(0, 10),
    durationMinutes: 25,
  },
  {
    id: "octovine",
    name: "Octovine (Battle in Tarir)",
    map: "Auric Basin",
    category: "Heart of Thorns",
    startsUtc: every2h(1, 0),
    durationMinutes: 20,
  },
  {
    id: "chak-gerent",
    name: "Chak Gerent (King of the Jungle)",
    map: "Tangled Depths",
    category: "Heart of Thorns",
    startsUtc: every2h(0, 30),
    durationMinutes: 20,
  },
  {
    id: "dragons-stand",
    name: "Blighting Towers",
    map: "Dragon's Stand",
    category: "Heart of Thorns",
    startsUtc: every2h(1, 30),
    durationMinutes: 60,
  },

  {
    id: "casino-blitz",
    name: "Casino Blitz",
    map: "Crystal Oasis",
    category: "Path of Fire",
    startsUtc: every2h(0, 5),
    durationMinutes: 20,
  },
  {
    id: "buried-treasure",
    name: "Buried Treasure",
    map: "Desert Highlands",
    category: "Path of Fire",
    startsUtc: every2h(1, 0),
    durationMinutes: 20,
  },
  {
    id: "path-to-ascension",
    name: "The Path to Ascension",
    map: "Elon Riverlands",
    category: "Path of Fire",
    startsUtc: every2h(1, 30),
    durationMinutes: 25,
  },
  {
    id: "maws-of-torment",
    name: "Maws of Torment",
    map: "The Desolation",
    category: "Path of Fire",
    startsUtc: every2h(1, 0),
    durationMinutes: 25,
  },
  {
    id: "serpents-ire",
    name: "Serpents' Ire",
    map: "Domain of Vabbi",
    category: "Path of Fire",
    startsUtc: every2h(0, 30),
    durationMinutes: 25,
  },

  {
    id: "dry-top-sandstorm",
    name: "Sandstorm",
    map: "Dry Top",
    category: "Living World",
    startsUtc: hourly(40),
    durationMinutes: 20,
  },
  {
    id: "saidras-haven",
    name: "Saidra's Haven",
    map: "Lake Doric",
    category: "Living World",
    startsUtc: every2h(1, 0),
    durationMinutes: 25,
  },
  {
    id: "palawadan",
    name: "Palawadan",
    map: "Domain of Istan",
    category: "Living World",
    startsUtc: every2h(1, 45),
    durationMinutes: 25,
  },
  {
    id: "death-branded-shatterer",
    name: "Death-Branded Shatterer",
    map: "Jahai Bluffs",
    category: "Living World",
    startsUtc: every2h(1, 15),
    durationMinutes: 20,
  },
  {
    id: "thunderhead-keep",
    name: "Thunderhead Keep",
    map: "Thunderhead Peaks",
    category: "Living World",
    startsUtc: every2h(1, 45),
    durationMinutes: 25,
  },

  {
    id: "drakkar",
    name: "Drakkar",
    map: "Bjora Marches",
    category: "Icebrood Saga",
    startsUtc: every2h(1, 5),
    durationMinutes: 25,
  },
  {
    id: "metal-legion-concert",
    name: "Metal Legion Concert",
    map: "Grothmar Valley",
    category: "Icebrood Saga",
    startsUtc: every2h(1, 40),
    durationMinutes: 20,
  },
  {
    id: "dragonstorm",
    name: "Dragonstorm (public)",
    map: "Eye of the North",
    category: "Icebrood Saga",
    startsUtc: every2h(1, 0),
    durationMinutes: 25,
  },

  {
    id: "aetherblade-assault",
    name: "Aetherblade Assault",
    map: "Seitung Province",
    category: "End of Dragons",
    startsUtc: every2h(1, 30),
    durationMinutes: 25,
  },
  {
    id: "kaineng-blackout",
    name: "Kaineng Blackout",
    map: "New Kaineng City",
    category: "End of Dragons",
    startsUtc: every2h(0, 0),
    durationMinutes: 25,
  },
  {
    id: "gang-war",
    name: "Gang War",
    map: "The Echovald Wilds",
    category: "End of Dragons",
    startsUtc: every2h(0, 30),
    durationMinutes: 25,
  },
  {
    id: "battle-for-the-jade-sea",
    name: "The Battle for the Jade Sea",
    map: "Dragon's End",
    category: "End of Dragons",
    startsUtc: every2h(1, 0),
    durationMinutes: 60,
  },

  {
    id: "unlocking-the-wizards-tower",
    name: "Unlocking the Wizard's Tower",
    map: "Skywatch Archipelago",
    category: "Secrets of the Obscure",
    startsUtc: every2h(1, 0),
    durationMinutes: 25,
  },
  {
    id: "defense-of-amnytas",
    name: "Defense of Amnytas",
    map: "Amnytas",
    category: "Secrets of the Obscure",
    startsUtc: every2h(0, 0),
    durationMinutes: 25,
  },
  {
    id: "convergence-outer-nayos",
    name: "Convergence: Outer Nayos (public)",
    map: "Outer Nayos",
    category: "Secrets of the Obscure",
    startsUtc: every3h(1, 30),
    durationMinutes: 30,
  },

  {
    id: "of-mists-and-monsters",
    name: "Of Mists and Monsters",
    map: "Janthir Syntri",
    category: "Janthir Wilds",
    startsUtc: every2h(0, 30),
    durationMinutes: 25,
  },
  {
    id: "a-titanic-voyage",
    name: "A Titanic Voyage",
    map: "Bava Nisos",
    category: "Janthir Wilds",
    startsUtc: every2h(1, 20),
    durationMinutes: 25,
  },
];

/**
 * Plain-language info shown when an event is expanded on the timers
 * page: what the fight actually is, what you can expect to walk away
 * with, and anything worth knowing before you show up. Rewards are
 * the usual outcomes, not guarantees; rare drops are called out as
 * chances. Checked against the Guild Wars 2 Wiki (GFDL) 2026-12-21.
 */
export interface EventRewardCurrency {
  /** Official GW2 API currency id (`/v2/currencies`). */
  id: number;
  /** Exact phrase in the reward text naming this currency. */
  match: string;
}

export interface EventReward {
  text: string;
  /**
   * Catalog items named in the text, when the reward names real items.
   * The web layer resolves each by exact name and renders it with the
   * same icon/rarity/link formatting as every other page. Every named
   * catalog item in a reward belongs here, not just the headline one.
   */
  items?: readonly string[];
  /**
   * Wallet currencies named in the text. The web layer resolves each
   * by API id and renders icon + name; generic loot stays plain text.
   */
  currencies?: readonly EventRewardCurrency[];
}

export interface EventInfo {
  /** One or two sentences: what happens and how it plays. */
  about: string;
  /** Guild Wars 2 Wiki page title for the full guide. */
  wiki: string;
  /** Expected drops/resources, most reliable first. */
  rewards: readonly (string | EventReward)[];
  /** Optional heads-up: coordination, requirements, or timing. */
  tip?: string;
}

const WORLD_BOSS_REWARDS = [
  "Daily bonus chest with rare-or-better gear (once per account, level 40+)",
  {
    text: "Ground chest with Dragonite Ore and gear (once per character per day)",
    items: ["Dragonite Ore"],
  },
  {
    text: "Event rewards: Karma, Coin, and experience",
    currencies: [
      { id: 2, match: "Karma" },
      { id: 1, match: "Coin" },
    ],
  },
] as const;

const HERO_CHOICE: EventReward = {
  text: "Daily Hero's Choice Chest (pick an Amalgamated Gemstone to sell or save for legendaries)",
  items: ["Amalgamated Gemstone"],
};

export const EVENT_INFO: Readonly<Record<string, EventInfo>> = {
  "svanir-shaman-chief": {
    wiki: "Svanir Shaman Chief",
    about:
      "A Sons of Svanir shaman channels a huge ice elemental in the snowfields. A starter world boss: show up, hit the boss, collect the chest.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "fire-elemental": {
    wiki: "Fire Elemental",
    about:
      "An Inquest experiment gone wrong: a giant fire elemental erupts in the reactor. One of the first world bosses new players meet.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "great-jungle-wurm": {
    wiki: "Great Jungle Wurm",
    about:
      "A massive jungle wurm bursts out of a swamp clearing. Straightforward burn-the-boss fight with smaller wurms to clear.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "shadow-behemoth": {
    wiki: "Shadow Behemoth",
    about:
      "A towering shadow creature rises from the Queensdale swamp, opening portals that spawn adds. The classic first world boss.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "admiral-taidha-covington": {
    wiki: "Admiral Taidha Covington",
    about:
      "Pirates assault a Lionguard fort; defend the fort, then kill Admiral Taidha Covington herself when she lands.",
    rewards: WORLD_BOSS_REWARDS,
  },
  megadestroyer: {
    wiki: "Megadestroyer",
    about:
      "A Destroyer champion of Primordus climbs out of a volcano caldera. Kill it before it destroys the asura gate defenses.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "the-shatterer": {
    wiki: "The Shatterer",
    about:
      "Kralkatorrik's crystal dragon lieutenant lands in the Blazeridge Steppes. Break its defiance bar with crowd control to ground it for bonus damage.",
    rewards: [...WORLD_BOSS_REWARDS, "Chance at Branded weapon skins"],
    tip: "Bring crowd-control skills; breaking the bar is the whole mechanic.",
  },
  "modniir-ulgoth": {
    wiki: "Modniir Ulgoth",
    about:
      "Centaur warlord Ulgoth leads an assault on a Seraph camp. Defend the camp through waves, then kill Ulgoth.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "golem-mark-ii": {
    wiki: "Golem Mark II",
    about:
      "An Inquest golem prototype rampages through Mount Maelstrom, shielded by generators you destroy first.",
    rewards: WORLD_BOSS_REWARDS,
  },
  "claw-of-jormag": {
    wiki: "Claw of Jormag",
    about:
      "Jormag's champion dragon attacks an ice wall in Frostgorge Sound. A longer, multi-phase fight: destroy its shield, then burn the dragon.",
    rewards: [...WORLD_BOSS_REWARDS, "Chance at Corrupted weapon skins"],
  },
  "tequatl-the-sunless": {
    wiki: "Tequatl the Sunless",
    about:
      "The undead dragon Tequatl assaults the Splintered Coast. The original hardcore world boss: defend turrets, kill fingers, and burn the dragon in coordinated phases.",
    rewards: [
      {
        text: "Exotic Dragon Chest: rare gear, Dragonite Ore, and crafting materials",
        items: ["Dragonite Ore"],
      },
      {
        text: "Small chance at Tequatl's Hoard (ascended weapon) or Sunless weapon skins",
        items: ["Tequatl's Hoard"],
      },
      "One of the better gold-per-run world bosses",
    ],
    tip: "Needs an organized map. Arrive 10+ minutes early and join a squad in LFG.",
  },
  "triple-trouble": {
    wiki: "Triple Trouble",
    about:
      "Three evolved jungle wurm heads must die within a minute of each other, each with its own mechanic and its own squad. The most coordination-heavy world boss.",
    rewards: [
      "Great Jungle Wurm chest: rare gear and materials",
      {
        text: "Small chance at Pile of Regurgitated Armor (ascended armor piece)",
        items: ["Pile of Regurgitated Armor"],
      },
    ],
    tip: "Do not just show up: find an organized run in LFG and get your assigned head and role.",
  },
  "karka-queen": {
    wiki: "Karka Queen",
    about:
      "The karka broodmother surfaces on Southsun Cove after the island event chain. Dies fast when a crowd is waiting.",
    rewards: [
      "Karka Queen chest: rare gear and materials",
      "Chance at Karka weapon skins",
    ],
    tip: "Arrive early; she can die in a couple of minutes.",
  },
  "ley-line-anomaly": {
    wiki: "Ley-Line Anomaly",
    about:
      "A roaming anomaly of ley-line energy appears on a rotating core map. Chase it down and break its defiance bar repeatedly to kill it.",
    rewards: [
      {
        text: "One Mystic Coin per day (used in legendary crafting and Mystic Forge recipes)",
        items: ["Mystic Coin"],
      },
      "Event rewards and experience",
    ],
    tip: "The map rotates; check the event notification in game for which map it is on.",
  },
  "verdant-brink-night-bosses": {
    wiki: "Night and the Enemy",
    about:
      "At night the Mordrem attack Verdant Brink's rally points; defend them, then hunt the canopy bosses that spawn above the jungle.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Airship Parts (map currency for Bladed armor and other rewards)",
        currencies: [{ id: 19, match: "Airship Parts" }],
      },
      {
        text: "Pact Crowbar-opened cargo chests with gear and materials",
        currencies: [{ id: 41, match: "Pact Crowbar" }],
      },
    ],
    tip: "Requires Heart of Thorns. Participation tier improves rewards, so join for the defense phase, not just the bosses.",
  },
  octovine: {
    wiki: "Battle in Tarir",
    about:
      "Four teams assault the Octovine guarding the golden city of Tarir from four sides at once, then loot the city's vaults. The friendliest Heart of Thorns meta and a classic daily.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Aurillium (map currency) and Exalted Keys for the vault chests",
        currencies: [
          { id: 22, match: "Aurillium" },
          { id: 37, match: "Exalted Keys" },
        ],
      },
      "Vault chests full of unidentified gear and materials",
      {
        text: "Very small chance at a Vial of Liquid Aurillium from the grand chests",
        items: ["Vial of Liquid Aurillium"],
      },
    ],
    tip: "Requires Heart of Thorns. The four sides must kill within two minutes of each other; follow your lane commander's calls.",
  },
  "chak-gerent": {
    wiki: "King of the Jungle",
    about:
      "Four lanes defend the asura lab in Tangled Depths against the Chak Gerent, a giant chak that surfaces in each lane. Break its bar, burn it, repeat.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Ley Line Crystals (map currency) and Chak Acid for the wall caches",
        currencies: [
          { id: 20, match: "Ley Line Crystals" },
          { id: 42, match: "Chak Acid" },
        ],
      },
      {
        text: "Very small chance at a Chak Egg Sac (craftable into the Chak Infusion)",
        items: ["Chak Egg Sac"],
      },
    ],
    tip: "Requires Heart of Thorns. Arrive early to reach your lane; Tangled Depths is a maze.",
  },
  "dragons-stand": {
    wiki: "Dragon's Stand (meta event)",
    about:
      "Three lanes push through Dragon's Stand to the Blighting Towers and the Mouth of Mordremoth. A full map-wide campaign that takes most of an hour.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Crystalline Ore from Noxious Pods (needed for Heart of Thorns legendaries)",
        items: ["Crystalline Ore"],
      },
      {
        text: "Noxious Pods opened with a Machete, plus chests with gear and materials",
        currencies: [{ id: 38, match: "Machete" }],
      },
    ],
    tip: "Requires Heart of Thorns. Join a fresh map at the start; late joiners get poor participation rewards.",
  },
  "casino-blitz": {
    wiki: "Casino Blitz",
    about:
      "Chaotic minigames and choya pinata smashing in the Amnoon casino, ending with a giant legendary pinata.",
    rewards: [
      {
        text: "Casino Coins for casino rewards",
        items: ["Casino Coin"],
      },
      "Unidentified gear and materials",
      {
        text: "Very small chance at the Festive Confetti Infusion from the pinata",
        items: ["Festive Confetti Infusion"],
      },
    ],
    tip: "Requires Path of Fire.",
  },
  "buried-treasure": {
    wiki: "The Search for Buried Treasure",
    about:
      "A treasure hunt across Desert Highlands: dig up buried chests with treasure hunting kits while the event is active.",
    rewards: [
      {
        text: "Buried chests with gear, materials, and Trade Contracts",
        currencies: [{ id: 34, match: "Trade Contracts" }],
      },
      "Unidentified gear",
    ],
    tip: "Requires Path of Fire. Stock up on treasure hunting kits first.",
  },
  "path-to-ascension": {
    wiki: "The Path to Ascension",
    about:
      "Escort the Sunspears through the Elon Riverlands to reclaim their sanctuary from the Forged.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Trade Contracts and unidentified gear",
        currencies: [{ id: 34, match: "Trade Contracts" }],
      },
    ],
    tip: "Requires Path of Fire.",
  },
  "maws-of-torment": {
    wiki: "Maws of Torment",
    about:
      "Destroy the three Maws of Torment in the Desolation, giant branded wurms that spawn waves of branded creatures.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Trade Contracts, Elegy Mosaics, and unidentified gear",
        currencies: [
          { id: 34, match: "Trade Contracts" },
          { id: 35, match: "Elegy Mosaics" },
        ],
      },
    ],
    tip: "Requires Path of Fire. The three maws are fought by separate groups.",
  },
  "serpents-ire": {
    wiki: "Serpents' Ire",
    about:
      "Awakened serpents attack the Vehtendi Academy in the Domain of Vabbi; defend the academy and kill the serpents.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Trade Contracts and unidentified gear",
        currencies: [{ id: 34, match: "Trade Contracts" }],
      },
    ],
    tip: "Requires Path of Fire.",
  },
  "dry-top-sandstorm": {
    wiki: "Sandstorm!",
    about:
      "A sandstorm sweeps Dry Top, burying chests and waking champions. Hunt buried chests and boss events before it passes.",
    rewards: [
      {
        text: "Geodes (map currency for Ambrite weapons and recipes)",
        currencies: [{ id: 25, match: "Geodes" }],
      },
      "Buried chests with gear and materials",
    ],
  },
  "saidras-haven": {
    wiki: "White Mantle Control: Saidra's Haven",
    about:
      "White Mantle forces attack Saidra's Haven in Lake Doric; defend the town and its supply lines.",
    rewards: [
      { text: "Jade Shards (map currency)", items: ["Jade Shard"] },
      "Leather and unidentified gear from the many enemies",
    ],
    tip: "Requires Living World Season 3. A popular leather farm.",
  },
  palawadan: {
    wiki: "Palawadan, Jewel of Istan",
    about:
      "Storm the corsair city of Palawadan in the Domain of Istan: break the gates, kill the champions, and loot the vaults. One of the best gold metas in the game.",
    rewards: [
      {
        text: "Kralkatite Ore (map currency) and Volatile Magic",
        items: ["Kralkatite Ore"],
        currencies: [{ id: 45, match: "Volatile Magic" }],
      },
      "Corsair caches and chests full of unidentified gear and materials",
      "Strong raw gold from loot and salvage",
    ],
    tip: "Requires Living World Season 4. Join an organized map early for full participation.",
  },
  "death-branded-shatterer": {
    wiki: "Death-Branded Shatterer",
    about:
      "A branded echo of the Shatterer attacks the Jahai Bluffs. Break its defiance bar with crowd control to ground it.",
    rewards: [
      {
        text: "Branded Mass (map currency) and unidentified gear",
        items: ["Branded Mass"],
      },
      {
        text: "Very small chance at the Crystal Infusion",
        items: ["Crystal Infusion"],
      },
    ],
    tip: "Requires Living World Season 4.",
  },
  "thunderhead-keep": {
    wiki: "Thunderhead Keep (meta event)",
    about:
      "Defend Thunderhead Keep in the Thunderhead Peaks against the Branded, then drive them from the mine.",
    rewards: [
      {
        text: "Branded Mass (map currency) and unidentified gear",
        items: ["Branded Mass"],
      },
      "Chests with materials after the defense",
    ],
    tip: "Requires Living World Season 4.",
  },
  drakkar: {
    wiki: "Drakkar",
    about:
      "Jormag's champion Drakkar surfaces in the frozen lake of Bjora Marches. A long fight with essence mechanics and add phases.",
    rewards: [
      {
        text: "Eternal Ice Shards (convertible to other map currencies)",
        items: ["Eternal Ice Shard"],
      },
      {
        text: "Drakkar's Hoard and reward chests with gear and materials",
        items: ["Drakkar's Hoard"],
      },
    ],
    tip: "Requires Icebrood Saga. Essence manipulation masteries help with the bonus chests.",
  },
  "metal-legion-concert": {
    wiki: "A Concert for the Ages",
    about:
      "A charr metal concert in Grothmar Valley, complete with crowd events and a finale. Mostly a fun, low-pressure meta.",
    rewards: [
      "Concert rewards, gear, and materials",
      {
        text: "Hatched Chili (Grothmar Valley map currency)",
        items: ["Hatched Chili"],
      },
    ],
    tip: "Requires Icebrood Saga.",
  },
  dragonstorm: {
    wiki: "Dragonstorm",
    about:
      "A public instanced battle against the dragon champions in the Eye of the North: split into two groups, kill both, then finish them together.",
    rewards: [
      {
        text: "Eternal Ice Shards and Memory of Aurene",
        items: ["Eternal Ice Shard", "Memory of Aurene"],
      },
      "Reward chests with gear and materials",
      {
        text: "Very small chance at the Pristine Dragon's Eye infusion",
        items: ["Pristine Dragon's Eye"],
      },
    ],
    tip: "Requires Icebrood Saga. Enter the public instance from the Eye of the North portal.",
  },
  "aetherblade-assault": {
    wiki: "Aetherblade Assault",
    about:
      "Aetherblades assault Seitung Province; defend the docks and drive off their airship.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Writ of Seitung Province and Imperial Favor (map currencies)",
        items: ["Writ of Seitung Province"],
        currencies: [{ id: 68, match: "Imperial Favor" }],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires End of Dragons.",
  },
  "kaineng-blackout": {
    wiki: "Kaineng Blackout",
    about:
      "The power grid of New Kaineng City fails; restore power across the city districts and defend the engineers.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Writ of New Kaineng City and Imperial Favor",
        items: ["Writ of New Kaineng City"],
        currencies: [{ id: 68, match: "Imperial Favor" }],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires End of Dragons.",
  },
  "gang-war": {
    wiki: "The Gang War of Echovald",
    about:
      "The Jade Brotherhood and the Speakers fight for the Echovald Wilds; pick off gang champions across the forest.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Writ of Echovald Wilds and Imperial Favor",
        items: ["Writ of Echovald Wilds"],
        currencies: [{ id: 68, match: "Imperial Favor" }],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires End of Dragons.",
  },
  "battle-for-the-jade-sea": {
    wiki: "The Battle for the Jade Sea",
    about:
      "The climax of End of Dragons: escort three teams to Harvest Temple and subdue Soo-Won, mother of the Elder Dragons. Long, organized, and fail-able.",
    rewards: [
      {
        text: "Daily Hero's Choice Chest: pick an Antique Summoning Stone (valuable legendary material) or an Amalgamated Gemstone",
        items: ["Antique Summoning Stone", "Amalgamated Gemstone"],
      },
      {
        text: "Writ of Dragon's End, Imperial Favor, and bonus chests from contributor stacks",
        items: ["Writ of Dragon's End"],
        currencies: [{ id: 68, match: "Imperial Favor" }],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires End of Dragons. Arrive early, join an organized squad, and do preparation events for contributor stacks.",
  },
  "unlocking-the-wizards-tower": {
    wiki: "Unlocking the Wizard's Tower",
    about:
      "Fight through the Skywatch Archipelago to unlock the Wizard's Tower from the Kryptis.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Pinches of Stardust and Static Charge (map currencies)",
        currencies: [
          { id: 73, match: "Pinches of Stardust" },
          { id: 72, match: "Static Charge" },
        ],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires Secrets of the Obscure.",
  },
  "defense-of-amnytas": {
    wiki: "The Defense of Amnytas",
    about:
      "Defend the bastions of Amnytas against Nourys and the Kryptis, closing rifts across the floating city.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Pinches of Stardust, Astral Coins, and unidentified gear",
        currencies: [{ id: 73, match: "Pinches of Stardust" }],
      },
      "Magnificent and small reward chests around the city",
    ],
    tip: "Requires Secrets of the Obscure. Participation tier drives rewards, so join from the start.",
  },
  "convergence-outer-nayos": {
    wiki: "Convergence: Outer Nayos",
    about:
      "A public instanced Convergence: waves of Kryptis and a boss in Outer Nayos, entered through a portal.",
    rewards: [
      "Rift essence (used for legendary armor crafting)",
      "Reward chests with gear, materials, and map currency",
    ],
    tip: "Requires Secrets of the Obscure. Enter the public instance when it opens.",
  },
  "of-mists-and-monsters": {
    wiki: "Of Mists and Monsters",
    about:
      "Defend the kodan settlements of Janthir Syntri against the titanspawn and their champions.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Ursus Oblige (map currency) and kodan caches",
        currencies: [{ id: 76, match: "Ursus Oblige" }],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires Janthir Wilds.",
  },
  "a-titanic-voyage": {
    wiki: "A Titanic Voyage",
    about:
      "Push into Bava Nisos and confront the titanspawn brood in the depths of Janthir.",
    rewards: [
      HERO_CHOICE,
      {
        text: "Ursus Oblige and reward caches",
        currencies: [{ id: 76, match: "Ursus Oblige" }],
      },
      "Unidentified gear and materials",
    ],
    tip: "Requires Janthir Wilds.",
  },
};
