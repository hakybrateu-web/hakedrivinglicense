// ------------------------------------------------------------------
// match.js - match state machine (countdown -> fighting -> results)
// ------------------------------------------------------------------

export class MatchMachine {
  constructor(engine) {
    this.engine = engine;
    this.reset();
  }

  reset() {
    this.phase = 'idle'; // idle | countdown | fighting | results | paused
    this.phaseEndsAt = 0;
    this.matchNumber = 0;
    this.prevPhase = null;
    this.pausedRemaining = 0;
  }

  get match() {
    return this.engine.match;
  }

  newMatch() {
    this.matchNumber += 1;
    this.engine.match = {
      number: this.matchNumber,
      phase: 'countdown',
      startedAt: this.engine.now,
      endsAt: this.engine.now + this.engine.cfg.match.countdownSec * 1000,
      kos: { red: 0, blue: 0 },
      damage: { red: 0, blue: 0 },
    };
    this.phase = 'countdown';
    this.engine.beginMatchState();
    this.engine.pushEvent({ t: 'phase', phase: 'countdown', n: this.matchNumber, endsAt: this.match.endsAt });
    this.engine.pushAnnouncement(`MEČ ${this.matchNumber} POČINJE!`, 'match');
  }

  startFighting() {
    this.phase = 'fighting';
    this.match.phase = 'fighting';
    this.match.endsAt = this.engine.now + this.engine.cfg.match.durationSec * 1000;
    this.engine.pushEvent({ t: 'phase', phase: 'fighting', endsAt: this.match.endsAt });
    this.engine.pushAnnouncement('BORBAAA!', 'match');
  }

  finishMatch() {
    this.phase = 'results';
    this.match.phase = 'results';
    const kos = this.match.kos;
    const dmg = this.match.damage;
    let winner = null;
    if (kos.red !== kos.blue) winner = kos.red > kos.blue ? 'red' : 'blue';
    else if (dmg.red !== dmg.blue) winner = dmg.red > dmg.blue ? 'red' : 'blue';
    this.match.winner = winner;
    this.match.endsAt = this.engine.now + this.engine.cfg.match.resultSec * 1000;
    this.engine.pushEvent({
      t: 'phase',
      phase: 'results',
      winner,
      kos: { ...kos },
      damage: { red: Math.round(dmg.red), blue: Math.round(dmg.blue) },
      top: this.engine.topPlayers(5).map((p) => ({ id: p.id, name: p.nickname, team: p.team, dmg: Math.round(p.damageMatch), sim: p.sim })),
      endsAt: this.match.endsAt,
    });
    this.engine.pushAnnouncement(
      winner ? `${this.engine.teamName(winner)} POBJEĐUJE!` : 'NEREŠENO!',
      winner === 'red' ? 'red' : winner === 'blue' ? 'blue' : 'match'
    );
  }

  pause() {
    if (this.phase === 'paused') return false;
    if (this.phase !== 'countdown' && this.phase !== 'fighting') return false;
    this.prevPhase = this.phase;
    this.pausedRemaining = Math.max(0, this.match.endsAt - this.engine.now);
    this.phase = 'paused';
    this.match.phase = 'paused';
    this.engine.pushEvent({ t: 'phase', phase: 'paused' });
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = this.prevPhase || 'fighting';
    this.match.phase = this.phase;
    this.match.endsAt = this.engine.now + this.pausedRemaining;
    this.engine.pushEvent({ t: 'phase', phase: this.phase, endsAt: this.match.endsAt });
    return true;
  }

  /** Advance phases; call once per tick. */
  update() {
    if (this.phase === 'paused') return;
    const now = this.engine.now;

    if (this.phase === 'idle') {
      if (this.engine.cfg.match.autoStart) this.newMatch();
      return;
    }
    if (this.phase === 'countdown' && now >= this.match.endsAt) this.startFighting();
    else if (this.phase === 'fighting' && now >= this.match.endsAt) this.finishMatch();
    else if (this.phase === 'results' && now >= this.match.endsAt) {
      this.engine.applyMatchEndRules();
      this.newMatch();
    }
  }

  remainingSec() {
    if (this.phase === 'paused') return Math.ceil(this.pausedRemaining / 1000);
    if (this.phase === 'idle') return 0;
    return Math.max(0, Math.ceil((this.match.endsAt - this.engine.now) / 1000));
  }
}
