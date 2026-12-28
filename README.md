# CUSTOM FLOORS — a framework mod for other mods

`scripts/main.js` does not add gameplay for itself. It gives every other
mod a proper floor: register one object, get a descent floor with its own
palette, hazards, horde and warden at the seal — plus a generic warden AI
and ground painters so a floor mod never has to re-implement boss movement.

The registry lives in the base game (`src/modloader/modapi.js`), so floors
work even with this mod disabled — as long as every floor brings its own
`bossAI`. With this mod enabled (default), floors without one get the
generic AI below.

## Design: side-floors, not loop floors

A custom floor never takes a loop index. The base floors keep kinds 0–8
(0–4 loop, 5–7 deep, 8 = THE UNKNOWN) and every hardcoded `mapIdx`
special case (the Void at 4, the Saloon gate, deep weather) keeps its
meaning. A side-floor's warden is kind **1000+** (`boss:1000`, `boss:1001`, …
in registration order), so `Meta.slain`, the bounty, flawless records and
the Library's Book system all work unchanged.

You step aside into a side-floor from wherever the run is
(`ModAPI.enterCustomFloor(id)`); the portal out, after its warden falls,
resumes the loop one floor deeper. Entering from another side-floor keeps
the original return point. Solo only for now — co-op has no side-floor
sync yet, and `enterCustomFloor` refuses while a co-op run is active.

Known trade-off: `depth()` (difficulty scaling) is loop-relative, so a
side-floor stepped into early is scaled early. Use `depthBonus` to push a
floor's scaling up (e.g. `depthBonus: 8` makes it fight like floor IX).

## Registering a floor

```js
ModAPI.registerCustomFloor({
  id: "ember-foundry",                 // slug; stored as "<modId>:ember-foundry"
  name: "THE EMBER FOUNDRY",           // floor name (required)
  boss: "THE FOUNDRY HEART",           // warden name (required)

  // palette — the same fields a FLOORS[] entry carries (all optional)
  floor: "#170c08", grid: "rgba(122,62,38,0.4)", wallGlow: "#ff7a3d",
  line: "#3d2016", rockA: "#2e1710", rockB: "#251209", rockTop: "#472619",
  rocks: 18,                           // arena stone count
  hazards: 5, hazardType: "lava",      // "lava" | "water" | "ice"
  mirrors: 0,                          // mirror-pane rocks (Glass Choir style)
  newEnemy: "cinder",                  // the floor's signature horror
  extraEnemies: ["slagling", "slammer"], // join its wave pools, twice-weighted

  profile: { r: 50, hpMul: 1.75, spd: 66 },   // warden body

  bossIntro: "…",                      // toast when the seal wakes it
  bossLines: ["phase 2 line", "phase 3 line"],
  genericAI: { minions: [["cinder", 2], ["slagling", 2]] },
  // bossAI(b, dt) { … }               // optional full override — replaces
                                       // the generic AI entirely

  draw(g, env) { … },                  // optional ground treatment, gated
                                       // to this floor automatically

  chests: 4,                           // seal chests (null = loop default)
  noHealthBoxes: false,
  sealReady: false,                    // wake the warden immediately
  depthBonus: 0,

  onEnter(cf) {},                      // after setupFloor built the arena
  onBossSpawn(b) {},                   // the warden clawed in
  onBossArrive(b) {},                  // its telegraph ended
  onBossDeath(b, killer) {},           // it fell (before the ceremony)
  onExit(cf) {},                       // stepping back to the loop
});
```

Returns the stored floor object (with its allocated `.kind`), or `null` on
an invalid definition. Re-registering the same id from the same mod
replaces the definition and keeps the kind. Ids are namespaced by mod, so
two mods can both use `id: "foundry"`.

`registerPackage({ floors: [...] })` accepts the same definitions: entries
with `name` + `boss` become real side-floors; entries with only `draw`
stay ground treatments (`registerFloorTreatment`), as before.

Entering/leaving:

```js
ModAPI.enterCustomFloor("ember-foundry");        // bare id works if unique
ModAPI.enterCustomFloor("my-mod:ember-foundry"); // fully qualified
ModAPI.exitCustomFloor();                        // give up and move on
ModAPI.currentCustomFloor();                     // the live def or null
ModAPI.listCustomFloors();                       // every registered floor
```

## The generic warden AI

Unless a floor provides `bossAI(b, dt)`, the framework mod drives its
warden (`ModAPI.genericFloorBossAI`):

- phase gates at 66% / 33% vitality, each phase acting faster;
- rotating radial bullet rings, aimed fans at the nearest warden;
- a telegraphed charge (`CHARGING` float-text, then a committed rush);
- summons from phase 2, keeping distance-band movement with a strafe drift;
- contact damage like every other warden.

Tune it with `genericAI` (all optional):

| Option | Default | Meaning |
|---|---|---|
| `ringEvery` / `ringCount` / `ringSpeed` | 3.4s / 14 / 255 | radial ring cadence, count, bullet speed |
| `fanEvery` / `fanCount` | 1.7s / 5 | aimed fan cadence and width |
| `chargeEvery` | 7s | charge cadence |
| `summonEvery` / `minions` | 9s / `[["chaser",2]]` | summon cadence and `[type, count]` pairs |
| `contactDmg` | 16 | touch damage |
| `keepDist` | 270 | preferred fighting distance |

A custom `bossAI` owns the whole tick — movement (`b.vx/b.vy`), attacks,
phases, contact. Boss bodies from `makeBoss` carry the usual fields
(`hp/maxHp`, `phase`, `at`, `atk`, `spd/baseSpd`, `slowMul`, `color`,
`minionT`); enemy bullets are plain pushes onto `ebullets`
(`{x, y, vx, vy, r, dmg, t: 0, color}`, optional `homing`).

## Floor painters

`ModAPI.floorPainters` — deterministic (hash-seeded per tile, so patterns
stand still) world-space ground dressing for `draw(g, env)` treatments:

```js
draw(g, env) {
  ModAPI.floorPainters.cracks(g, env, { glow: "#ff5e2e", density: 0.26 });
  ModAPI.floorPainters.bookPiles(g, env, {});
  ModAPI.floorPainters.tiles(g, env, { a: "rgba(255,122,61,0.05)", skip: 0.3 });
  ModAPI.floorPainters.checker(g, env, {});
}
```

`env` provides `env.inWorld(fn)` / `env.inScreen(fn)`, `env.view`
(`{x0, y0, x1, y1, vw, vh, zoom}` world rect), `env.TILE` (90), `env.time`,
`env.Game`, `env.MAP` and `env.localPlayer()`.

## Enemy-less floors

Omit the warden and empty the horde:

```js
ModAPI.registerCustomFloor({
  id: "quiet-gallery",
  name: "THE QUIET GALLERY",
  boss: null,            // no warden sleeps under this seal (or just omit boss)
  enemies: false,        // no waves, no chest ambushes (alias: peaceful: true)
  portal: "open",        // the way out stands open at the grand seal
  chests: 2,             // chests still open — peacefully, one rune each
});
```

The three knobs compose independently:

| Field | Values | Meaning |
|---|---|---|
| `boss` | name, or `null`/omitted | the warden at the seal; none = enemy-less-capable |
| `enemies` | `true` (default) / `false` | waves and chest ambushes; the generic AI's summons respect it too (a custom `bossAI` must mind it itself). Alias: `peaceful: true` |
| `portal` | `"open"` / `"afterBoss"` (default with a boss) / `"off"` | when the way down opens. Default boss-less floors get `"open"`; `"off"` means your mod opens the exit itself (`exitCustomFloor()`, or your own portal) |

So an arena with a warden but no horde is `boss: "…", enemies: false`
(its seal wakes on the usual chest count, or immediately with
`sealReady: true`), and a pure exploration/social floor is
`boss: null, enemies: false` — no waves ever fire, chests yield their rune
without a trap, the seal HUD reads "NO HORRORS WAKE HERE", and stepping
into the open portal resumes the loop one floor deeper. A boss-less floor
that keeps its horde is allowed (waves, but no warden to fall) — the API
warns at registration, since only `portal: "open"` (the default) gives it
an exit.

## Mirror wardens (`bossFromPlayer`)

Set `bossFromPlayer: true` on a floor and its warden takes the local
player's shape: the boss name becomes the player's character name, and the
framework draws it through `drawWarden` at boss scale — any character
mod's custom drawing works, whatever you play. The ground ring under the
copy marks its hitbox, which matters on pale floors. (The boss still needs
a `boss` string as fallback name for non-mirror contexts.)

Shape and behaviour are separate choices. With no `bossAI`, the warden
fights with the generic AI (rings, fans, charges — THE WHITE ROOM II does
exactly this: your face, its own moves). For a true copy that fights with
the player's own weapon patterns, set
`bossAI: ModAPI.mirrorFloorBossAI`.

## Try the demos

This mod registers two demonstration floors:

- **THE EMBER FOUNDRY** (`custom-floors:ember-foundry`) — lava hazards,
  cinder horde, cracked glowing ground, THE FOUNDRY HEART.
- **THE PALE ARCHIVE** (`custom-floors:pale-archive`) — grey book-pile
  ground, mirror panes, shade horde, THE PALE ARCHIVIST.
- **THE QUIET GALLERY** (`custom-floors:quiet-gallery`) — the enemy-less
  demo: no warden, no horde, two peaceful chests, the way down standing open.
- **THE WHITE ROOM** (`custom-floors:white-room`) — a floor that is just a
  white room: no warden, no horde, no stone, no chests. White, faintly tiled
  underfoot so you can feel yourself move, the way down standing open.
- **THE WHITE ROOM II** (`custom-floors:white-room-2`) — the same empty white,
  but the seal holds a warden wearing **your shape and name**: drawn through
  `drawWarden` at boss scale (char, skin, runes, E.G.O. flags and all) under
  your character's name — yet fighting with an AI of its own (the generic
  ring/fan/charge patterns), not a copy of your moves. Floors that want
  byte-for-byte mirroring can set `bossAI: ModAPI.mirrorFloorBossAI` (the
  framework's mirror AI reads the player's live gun math, swings for melee
  characters, veil-bursts and blinks as the Wraith).

With the console mod enabled: `customfloor list`, then
`customfloor enter ember-foundry` mid-run — or `floors` to list everything
(loop + side-floors) and `tp <id|name>` to jump anywhere, side-floors
included. `customfloor exit` steps back to the loop. Disabling this mod
in the MODS panel removes the generic AI and the demos; floors with their
own `bossAI` keep working.
