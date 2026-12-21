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
