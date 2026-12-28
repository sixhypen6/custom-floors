/* =========================================================
   RUNEGUN MOD · CUSTOM FLOORS (framework — for other mods)
   ---------------------------------------------------------
   The registry lives in the base ModAPI (src/modloader/modapi.js):
   ModAPI.registerCustomFloor(def) / enterCustomFloor(id). This mod
   is the part every floor can share, so floor mods stay one object:

     · a GENERIC WARDEN AI for side-floors (rings, aimed fans, charges,
       summons, phase gates at 66%/33%) — a floor def may override it
       with its own bossAI(b, dt), or tune it with genericAI options;
     · FLOOR PAINTERS (ModAPI.floorPainters) for ground treatments:
       tiles, checker, cracks, book piles — deterministic per cell,
       drawn in world space underfoot;
     · wave-pool extras (def.extraEnemies join the floor's horde);
     · demonstration floors (incl. the enemy-less Quiet Gallery and a
       floor that is just a white room), and a `customfloor` command.

   A floor mod is then just:

     ModAPI.registerBundled({ id: "my-mod", … }, function (ModAPI) {
       ModAPI.registerCustomFloor({
         id: "ember-foundry", name: "THE EMBER FOUNDRY",
         boss: "THE FOUNDRY HEART", wallGlow: "#ff8a3d",
         hazards: 5, hazardType: "lava", newEnemy: "cinder",
         genericAI: { minions: [["cinder", 2]] },
         draw(g, env) { ModAPI.floorPainters.cracks(g, env, { glow: "#ff5e2e" }); },
       });
       // …and wherever it likes: ModAPI.enterCustomFloor("my-mod:ember-foundry")
     });

   See mods/custom-floors/README.md for the full definition reference.
   ========================================================= */
(function () {
  "use strict";

  (function (ModAPI) {
    if (window.__customFloorsInstalled) return;
    window.__customFloorsInstalled = true;

    /* ---------- generic warden AI for side-floors ---------- */
    function genericFloorBossAI(b, dt) {
      const cf = ModAPI.customFloorByKind(b.kind);
      if (!cf) { b.vx = b.vy = 0; return; }
      const P = (typeof nearestTarget === "function") ? nearestTarget(b.x, b.y)
              : (typeof nearestPlayer === "function") ? nearestPlayer(b.x, b.y) : null;
      if (!P) { b.vx = b.vy = 0; return; }
      const opt = Object.assign({
        ringEvery: 3.4, ringCount: 14, ringSpeed: 255,
        fanEvery: 1.7, fanCount: 5,
        chargeEvery: 7,
        summonEvery: 9, minions: [["chaser", 2]],
        contactDmg: 16, keepDist: 270,
      }, cf.genericAI || {});

      /* phase gates at 66% / 33% — every later phase hits a little faster */
      const frac = b.maxHp > 0 ? b.hp / b.maxHp : 1;
      const np = Math.max(b.phase || 1, frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3);
      if (np !== b.phase) {
        b.phase = np; b.at = 0.8; b.atk = "idle";
        Game.shake = Math.max(Game.shake, 12);
        if (typeof AudioFX !== "undefined" && AudioFX && AudioFX.bossRoar) AudioFX.bossRoar();
        const line = (cf.bossLines && cf.bossLines[np - 2]) ||
          [cf.boss + " STIRS", cf.boss + " RAGES", cf.boss + " UNRAVELS"][np - 1];
        if (typeof toast === "function") toast(line);
      }

      b.cfAtk = b.cfAtk || { ringT: 2.2, fanT: 1.1, chargeT: 5, summonT: 7, spin: 0 };
      const c = b.cfAtk;
      c.spin += dt * (0.5 + 0.25 * b.phase);
      const pace = 1 - (b.phase - 1) * 0.12;   // later phases act sooner

      /* radial ring, slowly rotating */
      c.ringT -= dt;
      if (c.ringT <= 0) {
        c.ringT = Math.max(1.3, opt.ringEvery * pace);
        const n = opt.ringCount + (b.phase - 1) * 4;
        for (let k = 0; k < n; k++) {
          const a = c.spin + k / n * TAU;
          ebullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * opt.ringSpeed, vy: Math.sin(a) * opt.ringSpeed,
            r: 6, dmg: 12, t: 0, color: b.color });
        }
        if (typeof AudioFX !== "undefined" && AudioFX && AudioFX.shoot) AudioFX.shoot();
      }

      /* aimed fan at the nearest warden */
      c.fanT -= dt;
      if (c.fanT <= 0) {
        c.fanT = Math.max(0.8, opt.fanEvery * pace);
        const base = angTo(b.x, b.y, P.x, P.y);
        const n = opt.fanCount + (b.phase >= 3 ? 2 : 0);
        for (let k = 0; k < n; k++) {
          const a = base + (k - (n - 1) / 2) * 0.16;
          ebullets.push({ x: b.x + Math.cos(a) * (b.r + 6), y: b.y + Math.sin(a) * (b.r + 6),
            vx: Math.cos(a) * 300, vy: Math.sin(a) * 300, r: 6, dmg: 12, t: 0, color: b.color });
        }
      }

      /* charge: a committed downhill rush at the warden's position */
      c.chargeT -= dt;
      if (c.chargeT <= 0 && b.cfChargeT <= 0) {
        c.chargeT = Math.max(3, opt.chargeEvery * pace);
        b.cfChargeT = 0.5;
        b.cfChargeAng = angTo(b.x, b.y, P.x + (P.vx || 0) * 0.3, P.y + (P.vy || 0) * 0.3);
        if (typeof floatText === "function") floatText(b.x, b.y - b.r - 14, "CHARGING", b.color, 13);
      }
      if (b.cfChargeT > 0) {
        b.cfChargeT -= dt;
        b.vx = Math.cos(b.cfChargeAng || 0) * 560 * (b.slowMul || 1);
        b.vy = Math.sin(b.cfChargeAng || 0) * 560 * (b.slowMul || 1);
      } else {
        /* hold a fighting distance: press in when far, back off when crowded,
           and drift sideways so the ring patterns keep walking */
        const dx = P.x - b.x, dy = P.y - b.y;
        const d = Math.hypot(dx, dy) || 1;
        const ux = dx / d, uy = dy / d;
        const radial = d > opt.keepDist + 60 ? 1 : d < opt.keepDist - 60 ? -0.6 : 0;
        const strafe = Math.sin(Game.time * 0.7 + b.kind) * 0.5;
        const sp = (b.spd || 70) * (b.slowMul || 1);
        b.vx = (ux * radial - uy * strafe) * sp;
        b.vy = (uy * radial + ux * strafe) * sp;
      }

      /* summons from phase 2 — the floor's own horde, capped like a tide
         (an enemy-less floor's warden, if it has one, summons nobody) */
      c.summonT -= dt;
      if (c.summonT <= 0 && b.phase >= 2 && cf.enemies !== false) {
        c.summonT = opt.summonEvery;
        if (enemies.length < 42) {
          for (const pair of opt.minions) {
            const type = pair[0], n = pair[1] || 1;
            if (typeof ETYPES !== "undefined" && !ETYPES[type]) continue;
            for (let i = 0; i < n; i++) {
              const a = rnd(0, TAU);
              enemies.push(spawnEnemy(type,
                clamp(b.x + Math.cos(a) * 130, 60, MAP.w - 60),
                clamp(b.y + Math.sin(a) * 130, 60, MAP.h - 60)));
            }
          }
          if (typeof floatText === "function") floatText(b.x, b.y - b.r - 18, "RISE", b.color, 13);
        }
      }

      /* contact - the same bite every other warden carries */
      if (!b.ghost && typeof contactHurt === "function") contactHurt(b, 2, opt.contactDmg);
      else if (!b.ghost && typeof aliveTargets === "function" && typeof hurtTarget === "function") {
        for (const p of aliveTargets()) {
          if (p.team === "p" && (p.cfContactCd || 0) > Game.time) continue;
          if (dist2(b.x, b.y, p.x, p.y) < (b.r + p.r + 2) ** 2) {
            if (p.team === "p") p.cfContactCd = Game.time + 0.6;
            hurtTarget(p, opt.contactDmg, b);
          }
        }
      }
    }
    ModAPI.genericFloorBossAI = genericFloorBossAI;

    /* ---------- the mirror warden: the boss IS the player's character ----------
       Same shape (drawn through drawWarden below), same gun math read live
       from the local player's mods — count, spread, twin, rear shots — at
       a little over half their cadence. Melee wardens swing instead,
       hybrids alternate, the Wraith tears its veil ring and blinks. */
    function whiteRoomMirrorAI(b, dt) {
      const lp = (typeof localPlayer === "function") ? localPlayer() : null;
      if (!lp || lp.hp <= 0) { b.vx = b.vy = 0; return; }
      const cf = ModAPI.customFloorByKind(b.kind);
      const mods = lp.mods || {};
      const ctype = (typeof charType === "function") ? charType(lp.char) : "ranged";
      b.mirror = b.mirror || { atkT: 1.2, alt: false };
      const m = b.mirror;

      const frac = b.maxHp > 0 ? b.hp / b.maxHp : 1;
      const np = Math.max(b.phase || 1, frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3);
      if (np !== b.phase) {
        b.phase = np; b.at = 0.8; b.atk = "idle";
        Game.shake = Math.max(Game.shake, 12);
        if (typeof AudioFX !== "undefined" && AudioFX && AudioFX.bossRoar) AudioFX.bossRoar();
        const line = (cf && cf.bossLines && cf.bossLines[np - 2]) ||
          [b.bossName + " SHOOTS BACK", b.bossName + " RAGES"][np - 1 + (np === 3 ? 0 : 0)] ||
          (b.bossName + " UNRAVELS");
        if (typeof toast === "function") toast(np === 3 ? (b.bossName + " UNRAVELS") : line);
      }

      const dx = lp.x - b.x, dy = lp.y - b.y;
      const d = Math.hypot(dx, dy) || 1;
      const ux = dx / d, uy = dy / d;
      const aim = Math.atan2(dy, dx);
      b.mirrorAim = aim;

      /* fighting distance is whatever YOUR character fights at */
      const band = ctype === "melee" ? 95 : ctype === "hybrid" ? 175 : 295;
      const radial = d > band + 50 ? 1 : d < band - 50 ? -0.65 : 0;
      const strafe = Math.sin(Game.time * 0.8 + b.kind) * 0.45;
      const sp = (b.spd || 90) * (b.slowMul || 1) * (ctype === "melee" ? 1.6 : 1.15);
      b.vx = (ux * radial - uy * strafe) * sp;
      b.vy = (uy * radial + ux * strafe) * sp;

      m.atkT -= dt;
      if (m.atkT <= 0) {
        const rate = clamp(mods.rate || 2, 0.8, 20);
        const jam = (typeof curseActive === "function" && curseActive(lp, "jam")) ? 1.8 : 1;
        m.atkT = clamp(1 / (rate * 0.55), 0.45, 2.0) * jam * (b.phase === 3 ? 0.75 : 1);
        b.mirrorKickT = 0.09;
        m.alt = !m.alt;

        if (lp.char === "wraith") {
          /* VEIL BURST, mirrored: the ring tears open around the copy… */
          b.mirrorVeilT = 0.45;
          for (let k = 0; k < 14; k++) {
            const a = k / 14 * TAU + Game.time;
            ebullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 240, vy: Math.sin(a) * 240,
              r: 6, dmg: 13, t: 0, color: "#5ee6ff" });
          }
          /* …and it slips to your blind side, like you slip to theirs */
          const ba = (lp.aim || 0) + Math.PI + rnd(-0.5, 0.5);
          if (particles.length < 460) for (let k = 0; k < 8; k++) particles.push({
            x: b.x + rnd(-24, 24), y: b.y + rnd(-24, 24), vx: rnd(-60, 60), vy: rnd(-60, 60),
            t: 0, life: rnd(0.2, 0.4), r: rnd(1.5, 3), color: "#5ee6ff" });
          b.x = clamp(lp.x + Math.cos(ba) * 190, 60, MAP.w - 60);
          b.y = clamp(lp.y + Math.sin(ba) * 190, 60, MAP.h - 60);
        } else if (ctype === "melee" || (ctype === "hybrid" && d < 200 && m.alt)) {
          /* your swing, swung back: full arc check against the real warden */
          const range = 130 + (lp.r || 13);
          if (d < range + (lp.r || 13)) {   /* the copy always faces you */
            const dmg = clamp(Math.round((mods.dmg || 10) * 1.6) + 6, 12, 55);
            hurtPlayer(lp, dmg, b);
          }
          if (particles.length < 460) for (let k = 0; k < 6; k++) {
            const a = aim + rnd(-0.9, 0.9);
            particles.push({ x: b.x + Math.cos(a) * 60, y: b.y + Math.sin(a) * 60,
              vx: Math.cos(a) * rnd(120, 300), vy: Math.sin(a) * rnd(120, 300),
              t: 0, life: rnd(0.12, 0.26), r: rnd(1.5, 3), color: pick(["#e8e9ec", "#ffd23d"]) });
          }
          Game.shake = Math.max(Game.shake, 3);
        } else {
          /* your gun, fired back: the fan your runes built, at enemy speed */
          const count = clamp(Math.round(mods.count || 1), 1, 7);
          const spread = clamp(mods.spread || 0.055, 0.03, 0.5);
          const speed = clamp(mods.speed || 540, 340, 720);
          const dmg = clamp(Math.round((mods.dmg || 10) * 0.8) + 5, 8, 42);
          const size = clamp(mods.size || 5, 4, 10);
          const shot = (ang, ox, oy) => ebullets.push({
            x: b.x + Math.cos(ang) * (b.r + 8) + ox, y: b.y + Math.sin(ang) * (b.r + 8) + oy,
            vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
            r: size, dmg, t: 0, color: "#ffd23d" });
          for (let i = 0; i < count; i++) {
            const off = (i - (count - 1) / 2) * spread * 2;
            shot(aim + off, 0, 0);
          }
          if (mods.twin) for (const s of [-1, 1]) {
            if (s < 0 || mods.twin >= 1) shot(aim, Math.cos(aim + Math.PI / 2) * 16 * s, Math.sin(aim + Math.PI / 2) * 16 * s);
          }
          if (mods.mirror) shot(aim + Math.PI, 0, 0);
          if (typeof AudioFX !== "undefined" && AudioFX && AudioFX.shoot) AudioFX.shoot();
        }
      }
      if (b.mirrorKickT > 0) b.mirrorKickT -= dt;
      if (b.mirrorVeilT > 0) b.mirrorVeilT -= dt;

      if (!b.ghost) {
        if (typeof contactHurt === "function") contactHurt(b, 2, 14);
        else for (const p of alivePlayers()) {
          if (dist2(b.x, b.y, p.x, p.y) < (b.r + p.r + 2) ** 2) hurtPlayer(p, 14, b);
        }
      }
    }

    /* other mods may opt into true mirroring for their own bossFromPlayer
       floors; White Room II itself prefers its own warden AI (below) */
    ModAPI.mirrorFloorBossAI = whiteRoomMirrorAI;

    /* the copy is drawn as you: drawWarden on a stand-in player built from
       the local warden (char, skin, runes, mods, E.G.O. flags and all),
       scaled up to warden size over a dark ground-ring so the hitbox reads
       on pale floors. Bosses always draw on the main context (draw.js
       defers them out of the glow layer), which drawWarden paints to. */
    function drawMirrorWarden(g, e, aimA, lp) {
      g.save();
      /* on a white arena a pale warden (BONE gunsmith!) needs its shadow
         to exist at all — a firm dark ring at hitbox size */
      g.fillStyle = "rgba(15,15,20,0.42)";
      g.beginPath(); g.ellipse(0, 0, e.r + 5, (e.r + 5) * 0.6, 0, 0, TAU); g.fill();
      g.strokeStyle = "rgba(35,35,40,0.9)"; g.lineWidth = 3;
      g.beginPath(); g.arc(0, 0, e.r + 3, 0, TAU); g.stroke();
      const mp = Object.assign({}, lp, {
        x: 0, y: 0, vx: e.vx || 0, vy: e.vy || 0, aim: aimA,
        r: lp.r || 13, hp: e.hp, maxHp: e.maxHp,
        kickT: e.mirrorKickT || 0, veilT: e.mirrorVeilT || 0,
        dashT: 0, dashCd: 0, iframes: 0, downed: false, gone: false,
      });
      g.scale(1.55, 1.55);
      try { drawWarden(mp); } catch (err) {}
      g.restore();
    }
    if (typeof window.drawCreatureBody === "function") {
      const origCreature = window.drawCreatureBody;
      window.drawCreatureBody = function (g, e, aimA) {
        const cf = (e && e.boss) ? ModAPI.customFloorByKind(e.kind) : null;
        if (cf && cf.bossFromPlayer && typeof localPlayer === "function") {
          const lp = localPlayer();
          if (lp && lp.char) { drawMirrorWarden(g, e, aimA, lp); return; }
        }
        return origCreature.apply(this, arguments);
      };
    }

    /* ---------- enemy-less floors: no waves, no ambushes ----------
       On a floor with enemies:false the wave clock never fires, and a
       chest opens peacefully (its rune, no trap) instead of springing
       an ambush. A floor's own bossAI remains its mod's responsibility. */
    if (typeof window.startWave === "function") {
      const origStartWave = window.startWave;
      window.startWave = function () {
        const cf = ModAPI.currentCustomFloor();
        if (cf && cf.enemies === false) return;
        return origStartWave.apply(this, arguments);
      };
    }
    if (typeof window.triggerAmbush === "function") {
      const origAmbush = window.triggerAmbush;
      window.triggerAmbush = function (chest) {
        const cf = ModAPI.currentCustomFloor();
        if (cf && cf.enemies === false) {
          if (typeof openChest === "function") openChest(chest);
          return;
        }
        return origAmbush.apply(this, arguments);
      };
    }

    /* ---------- extra horde for side-floors ---------- */
    if (typeof window.wavePool === "function") {
      const origPool = window.wavePool;
      window.wavePool = function () {
        const pool = origPool.apply(this, arguments);
        const cf = ModAPI.currentCustomFloor();
        if (cf) for (const t of cf.extraEnemies) {
          if (typeof ETYPES !== "undefined" && ETYPES[t]) pool.push(t, t);
        }
        return pool;
      };
    }

    /* ---------- floor painters (world-space ground dressing) ----------
       Deterministic per cell (a hash of the cell coords), so a pattern
       stands still instead of boiling every frame. All of them paint
       through env.inWorld; call them from a floor treatment's draw. */
    function cfHash(ix, iy) {
      const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
      return s - Math.floor(s);
    }
    ModAPI.floorPainters = {
      /* two-tone stone tiles with the odd cell skipped or cracked dark */
      tiles(g, env, o) {
        o = o || {};
        env.inWorld((gg, view) => {
          const T = o.tile || env.TILE || 90;
          const a = o.a || "rgba(255,255,255,0.045)", bcol = o.b || "rgba(0,0,0,0.14)";
          const skip = o.skip !== undefined ? o.skip : 0.18;
          for (let ix = Math.floor(view.x0 / T); ix * T < view.x1; ix++) {
            for (let iy = Math.floor(view.y0 / T); iy * T < view.y1; iy++) {
              if (cfHash(ix, iy) < skip) continue;
              gg.fillStyle = ((ix + iy) % 2 === 0) ? a : bcol;
              gg.fillRect(ix * T + 2, iy * T + 2, T - 4, T - 4);
            }
          }
        });
      },
      checker(g, env, o) {
        o = o || {};
        this.tiles(g, env, Object.assign({ skip: 0 }, o));
      },
      /* glowing fault lines wandering the stone */
      cracks(g, env, o) {
        o = o || {};
        env.inWorld((gg, view) => {
          const T = o.tile || env.TILE || 90;
          const glow = o.glow || "#ff5e2e", dark = o.dark || "rgba(0,0,0,0.55)";
          const density = o.density !== undefined ? o.density : 0.3;
          gg.lineCap = "round";
          for (let ix = Math.floor(view.x0 / T); ix * T < view.x1; ix++) {
            for (let iy = Math.floor(view.y0 / T); iy * T < view.y1; iy++) {
              const h = cfHash(ix, iy);
              if (h >= density) continue;
              let x = ix * T + h * T, y = iy * T + cfHash(iy, ix) * T;
              gg.strokeStyle = dark; gg.lineWidth = 5;
              gg.beginPath(); gg.moveTo(x, y);
              for (let k = 0; k < 4; k++) {
                x += (cfHash(ix + k, iy) - 0.3) * T * 0.7;
                y += (cfHash(ix, iy + k * 3) - 0.35) * T * 0.7;
                gg.lineTo(x, y);
              }
              gg.stroke();
              gg.strokeStyle = glow; gg.lineWidth = 1.6;
              gg.globalAlpha = 0.55 + 0.45 * Math.sin(Game.time * 2 + ix + iy);
              gg.stroke();
              gg.globalAlpha = 1;
            }
          }
        });
      },
      /* grey book-piles sprawled where the shelves gave out */
      bookPiles(g, env, o) {
        o = o || {};
        env.inWorld((gg, view) => {
          const T = o.tile || env.TILE || 90;
          const tones = o.tones || ["#2c2f36", "#3a3e47", "#23262d", "#454a56"];
          gg.lineWidth = 1;
          for (let ix = Math.floor(view.x0 / T); ix * T < view.x1; ix++) {
            for (let iy = Math.floor(view.y0 / T); iy * T < view.y1; iy++) {
              const h = cfHash(ix * 3 + 1, iy * 3 + 7);
              if (h >= (o.density !== undefined ? o.density : 0.34)) continue;
              const cx = ix * T + (0.2 + h * 0.5) * T, cy = iy * T + (0.25 + cfHash(iy, ix) * 0.45) * T;
              const n = 3 + Math.floor(cfHash(ix, iy * 5) * 4);
              for (let k = 0; k < n; k++) {
                const w = 26 + cfHash(ix + k, iy) * 22, hh = 7 + cfHash(iy + k, ix) * 4;
                gg.save();
                gg.translate(cx + (cfHash(ix * 7, iy + k) - 0.5) * 14, cy - k * 6);
                gg.rotate((cfHash(ix + k * 2, iy) - 0.5) * 0.5);
                gg.fillStyle = tones[Math.floor(cfHash(ix + k, iy * 3) * tones.length) % tones.length];
                gg.fillRect(-w / 2, -hh / 2, w, hh);
                gg.strokeStyle = "rgba(232,226,210,0.35)";
                gg.strokeRect(-w / 2 + 2, -hh / 2 + 1.5, w - 5, hh - 3);
                gg.restore();
              }
            }
          }
        });
      },
    };

    /* ---------- demonstration floors ---------- */
    ModAPI.registerCustomFloor({
      id: "ember-foundry",
      name: "THE EMBER FOUNDRY",
      boss: "THE FOUNDRY HEART",
      bossIntro: "THE FOUNDRY HEART IGNITES — THE FLOOR ITSELF IS THE FURNACE",
      bossLines: ["THE HEART STOKES THE COALS", "THE FOUNDRY SCREAMS ITS FURY"],
      floor: "#170c08", grid: "rgba(122,62,38,0.4)", wallGlow: "#ff7a3d",
      line: "#3d2016", rockA: "#2e1710", rockB: "#251209", rockTop: "#472619",
      rocks: 18, hazards: 5, hazardType: "lava",
      newEnemy: "cinder", extraEnemies: ["slagling", "slammer"],
      profile: { r: 50, hpMul: 1.75, spd: 66 },
      genericAI: { minions: [["cinder", 2], ["slagling", 2]] },
      draw(g, env) {
        ModAPI.floorPainters.cracks(g, env, { glow: "#ff5e2e", density: 0.26 });
        ModAPI.floorPainters.tiles(g, env, { a: "rgba(255,122,61,0.05)", b: "rgba(0,0,0,0.16)", skip: 0.3 });
      },
    });
    ModAPI.registerCustomFloor({
      id: "pale-archive",
      name: "THE PALE ARCHIVE",
      boss: "THE PALE ARCHIVIST",
      bossIntro: "THE PALE ARCHIVIST UNBINDS ITS LEDGER — EVERY PAGE A VERDICT",
      bossLines: ["THE ARCHIVIST TURNS THE PAGE", "THE LEDGER CLOSES OVER YOU"],
      floor: "#101216", grid: "rgba(150,155,170,0.24)", wallGlow: "#c8ccd6",
      line: "#23262e", rockA: "#1d2026", rockB: "#171a20", rockTop: "#3a3f4a",
      rocks: 30, hazards: 0, mirrors: 4,
      newEnemy: "shade", extraEnemies: ["wisp", "lumen"],
      profile: { r: 42, hpMul: 1.5, spd: 78 },
      genericAI: { minions: [["shade", 1], ["wisp", 2]], ringSpeed: 235 },
      draw(g, env) {
        ModAPI.floorPainters.bookPiles(g, env, {});
        ModAPI.floorPainters.tiles(g, env, { a: "rgba(200,204,214,0.04)", b: "rgba(0,0,0,0.12)", skip: 0.22 });
      },
    });
    /* the enemy-less demo: no warden, no horde — the way down simply
       stands open at the seal, and its two chests open peacefully */
    ModAPI.registerCustomFloor({
      id: "quiet-gallery",
      name: "THE QUIET GALLERY",
      boss: null,
      enemies: false,
      floor: "#0d100e", grid: "rgba(150,170,150,0.22)", wallGlow: "#a8c8a8",
      line: "#22281f", rockA: "#1b201b", rockB: "#151a16", rockTop: "#343d33",
      rocks: 14, hazards: 0,
      chests: 2,
      enterToast: "NOTHING WAKES HERE — THE WAY DOWN STANDS OPEN",
      draw(g, env) {
        ModAPI.floorPainters.tiles(g, env, { a: "rgba(168,200,168,0.04)", b: "rgba(0,0,0,0.12)", skip: 0.12 });
        ModAPI.floorPainters.bookPiles(g, env, { density: 0.22 });
      },
    });
    /* and the floor that is just a white room: no warden, no horde, no
       stone, no chests — white, faintly tiled so you can feel yourself
       move, and the way down standing open at the seal */
    ModAPI.registerCustomFloor({
      id: "white-room",
      name: "THE WHITE ROOM",
      boss: null,
      enemies: false,
      floor: "#e9e9e6", grid: "rgba(160,160,155,0.28)", wallGlow: "#ffffff",
      line: "#a9a9a2", rockA: "#dcdcd6", rockB: "#d2d2cb", rockTop: "#f4f4f0",
      rocks: 0, hazards: 0, mirrors: 0,
      chests: 0, noHealthBoxes: true,
      enterToast: "JUST A WHITE ROOM.",
      draw(g, env) {
        ModAPI.floorPainters.tiles(g, env, { a: "rgba(255,255,255,0.35)", b: "rgba(120,120,115,0.05)", skip: 0.04 });
      },
    });
    /* WHITE ROOM II: same empty white, but the seal holds a warden shaped
       exactly like you — your sprite and your name, fighting with an AI
       of its own rather than a copy of your moves */
    ModAPI.registerCustomFloor({
      id: "white-room-2",
      name: "THE WHITE ROOM II",
      boss: "YOUR OTHER SELF",
      bossFromPlayer: true,   // wears your shape and your name…
      bossLines: ["IT REMEMBERS IT IS NOT YOU", "IT UNRAVELS"],
      enemies: false,          // a duel, not a horde — its summons stay sheathed too
      sealReady: true,
      floor: "#e9e9e6", grid: "rgba(160,160,155,0.28)", wallGlow: "#ffffff",
      line: "#a9a9a2", rockA: "#dcdcd6", rockB: "#d2d2cb", rockTop: "#f4f4f0",
      rocks: 0, hazards: 0, mirrors: 0,
      chests: 0, noHealthBoxes: true,
      profile: { r: 20, hpMul: 1.6, spd: 95 },
      // …but fights with its OWN warden AI (the generic patterns above),
      // not a copy of your moves. A floor that wants byte-for-byte
      // mirroring can still set bossAI: ModAPI.mirrorFloorBossAI.
      genericAI: { ringEvery: 3.0, ringCount: 16, fanEvery: 1.5, fanCount: 5, chargeEvery: 6 },
      enterToast: "JUST A WHITE ROOM. AND YOU, IN IT.",
      draw(g, env) {
        ModAPI.floorPainters.tiles(g, env, { a: "rgba(255,255,255,0.4)", b: "rgba(110,110,105,0.07)", skip: 0.02 });
      },
    });

    /* ---------- console entry point ---------- */
    try {
      ModAPI.registerCommand("customfloor", (args) => {
        const sub = (args[0] || "list").toLowerCase();
        if (sub === "list") {
          const list = ModAPI.listCustomFloors();
          if (!list.length) return "No custom floors registered.";
          return "CUSTOM FLOORS:\n" + list.map(f =>
            "  " + f.id + " — " + f.name + " (warden: " + (f.boss || "none — enemy-less") + ", kind " + f.kind + ")" +
            (f.enemies === false ? " [ENEMY-LESS]" : "") +
            (ModAPI.currentCustomFloor() && ModAPI.currentCustomFloor().id === f.id ? "  ← YOU ARE HERE" : "")
          ).join("\n") + "\nEnter one with: customfloor enter <id>  (or: tp <id|name>)";
        }
        if (sub === "enter") {
          const id = args[1];
          if (!id) return "Usage: customfloor enter <id>  (try: customfloor list)";
          return ModAPI.enterCustomFloor(id)
            ? "Descending into " + ModAPI.getCustomFloor(id).name + "…"
            : "Could not enter '" + id + "' — needs an active solo run. See `customfloor list`.";
        }
        if (sub === "exit") return ModAPI.exitCustomFloor() ? "Stepping back to the loop…" : "You are not on a custom floor.";
        return "Usage: customfloor [list | enter <id> | exit]";
      }, { description: "List, enter and leave mod-registered side-floors", usage: "customfloor [list|enter <id>|exit]", aliases: ["cfloor"] });
    } catch (e) {}

    try { ModAPI.log("CUSTOM FLOORS armed — registerCustomFloor is open to every mod", "log"); } catch (e) {}
  })(window.ModAPI);
})();
